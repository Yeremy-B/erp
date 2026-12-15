import { Router } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { asientoLineas, cuentas } from '../db/schema.ts';
import { esDuplicado, estaEnUso } from '../db/errores.ts';
import { requireRol } from '../middleware/auth.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { crearXlsx, enviarXlsx, hoyEnChile } from '../services/excel.ts';
import {
  leerImportacion,
  modoImportacion,
  primerError,
  recibirExcel,
  type DefinicionImportacion,
} from '../services/importacion.ts';
import { idDeRuta, validar } from '../validar.ts';
import { parsearSiNo, textoDeCelda } from '../../shared/celdas.ts';
import {
  NOMBRE_TIPO_CUENTA,
  PLAN_BASE,
  compararCodigos,
  cuentaSchema,
  parsearTipoCuenta,
  type CuentaNueva,
} from '../../shared/contabilidad.ts';

/**
 * Plan de cuentas de la empresa activa. Todos los roles pueden verlo;
 * solo administración y contabilidad lo cambian.
 */
export const rutasCuentas = Router();
const puedeEditar = requireRol('administrador', 'contabilidad');

const columnas = {
  id: cuentas.id,
  codigo: cuentas.codigo,
  nombre: cuentas.nombre,
  tipo: cuentas.tipo,
  imputable: cuentas.imputable,
  activa: cuentas.activa,
};

async function listar(empresaId: number) {
  const lista = await obtenerDb().select(columnas).from(cuentas).where(eq(cuentas.empresaId, empresaId));
  return lista.sort((a, b) => compararCodigos(a.codigo, b.codigo));
}

rutasCuentas.get('/', async (req, res) => {
  res.json(await listar(req.empresaId!));
});

// ─── Excel ───────────────────────────────────────────────────────────────────

const COLUMNAS_EXCEL = [
  { titulo: 'Código', ancho: 14 },
  { titulo: 'Nombre', ancho: 40 },
  { titulo: 'Tipo', ancho: 20 },
  { titulo: 'Imputable', ancho: 12 },
  { titulo: 'Activa', ancho: 10 },
];

rutasCuentas.get('/plantilla', async (_req, res) => {
  const ejemplo = PLAN_BASE.slice(0, 6).map((c) => [
    c.codigo,
    c.nombre,
    NOMBRE_TIPO_CUENTA[c.tipo],
    c.imputable ? 'Sí' : 'No',
    'Sí',
  ]);
  enviarXlsx(res, 'plantilla-plan-de-cuentas.xlsx', await crearXlsx('Plan de cuentas', COLUMNAS_EXCEL, ejemplo));
});

rutasCuentas.get('/exportar', async (req, res) => {
  const filas = (await listar(req.empresaId!)).map((c) => [
    c.codigo,
    c.nombre,
    NOMBRE_TIPO_CUENTA[c.tipo],
    c.imputable ? 'Sí' : 'No',
    c.activa ? 'Sí' : 'No',
  ]);
  const archivo = await crearXlsx('Plan de cuentas', COLUMNAS_EXCEL, filas);
  enviarXlsx(res, `plan-de-cuentas-${hoyEnChile()}.xlsx`, archivo);
});

type CampoCuenta = 'codigo' | 'nombre' | 'tipo' | 'imputable' | 'activa';

/** Lo que trae una fila. `activa` es undefined si el Excel no tiene esa columna. */
type FilaCuenta = Omit<CuentaNueva, 'activa'> & { activa?: boolean };

const importacionCuentas: DefinicionImportacion<CampoCuenta, FilaCuenta> = {
  campos: {
    codigo: { titulos: ['codigo', 'cod', 'cod.', 'cuenta', 'numero', 'n° cuenta', 'codigo cuenta'], obligatorio: true },
    nombre: { titulos: ['nombre', 'descripcion', 'nombre cuenta', 'glosa'], obligatorio: true },
    tipo: { titulos: ['tipo', 'clasificacion', 'tipo cuenta', 'naturaleza'], obligatorio: true },
    imputable: { titulos: ['imputable', 'recibe movimientos', 'movimiento', 'de movimiento'], obligatorio: false },
    activa: { titulos: ['activa', 'activo', 'vigente'], obligatorio: false },
  },
  leerFila(celda) {
    const tipo = parsearTipoCuenta(textoDeCelda(celda('tipo')));
    if (!tipo) {
      return { error: `Tipo "${textoDeCelda(celda('tipo'))}" no reconocido. Usa Activo, Pasivo, Patrimonio, Pérdida o Ganancia` };
    }
    const imputable = parsearSiNo(celda('imputable'), true);
    if (imputable === null) return { error: 'En Imputable escribe Sí o No' };
    const valorActiva = celda('activa');
    const activa = valorActiva === undefined ? undefined : parsearSiNo(valorActiva, true);
    if (activa === null) return { error: 'En Activa escribe Sí o No' };

    const r = cuentaSchema.safeParse({
      codigo: textoDeCelda(celda('codigo')),
      nombre: textoDeCelda(celda('nombre')),
      tipo,
      imputable,
    });
    if (!r.success) return { error: primerError(r.error.issues) };
    return { dato: { ...r.data, activa } };
  },
  clave: (d) => d.codigo,
  nombreClave: 'El código',
};

/**
 * Importa el plan de cuentas desde Excel. Las cuentas nuevas se agregan y las que ya
 * existen (mismo código) se actualizan. Con modo=revisar solo cuenta lo que pasaría;
 * con modo=guardar aplica todo o nada: si una fila tiene error, no se guarda ninguna.
 */
rutasCuentas.post('/importar', puedeEditar, recibirExcel, async (req, res) => {
  const lectura = await leerImportacion(req.file!.buffer, importacionCuentas);
  if (!lectura.ok) return res.status(400).json({ error: lectura.error });
  const modo = modoImportacion(req);
  const empresaId = req.empresaId!;

  const resultado = await obtenerDb().transaction(async (tx) => {
    // Dos importaciones a la vez en la misma empresa esperan su turno.
    await tx.execute(sql`select pg_advisory_xact_lock(2001, ${empresaId})`);
    const existentes = new Map(
      (await tx.select(columnas).from(cuentas).where(eq(cuentas.empresaId, empresaId))).map((c) => [c.codigo, c]),
    );
    let nuevas = 0;
    let actualizadas = 0;
    let sinCambios = 0;
    const cambios: (() => Promise<unknown>)[] = [];
    for (const { dato } of lectura.filas) {
      const actual = existentes.get(dato.codigo);
      if (!actual) {
        nuevas++;
        cambios.push(() => tx.insert(cuentas).values({ empresaId, ...dato, activa: dato.activa ?? true }));
        continue;
      }
      const nuevo = { nombre: dato.nombre, tipo: dato.tipo, imputable: dato.imputable, activa: dato.activa ?? actual.activa };
      if (
        nuevo.nombre === actual.nombre &&
        nuevo.tipo === actual.tipo &&
        nuevo.imputable === actual.imputable &&
        nuevo.activa === actual.activa
      ) {
        sinCambios++;
        continue;
      }
      actualizadas++;
      cambios.push(() => tx.update(cuentas).set(nuevo).where(eq(cuentas.id, actual.id)));
    }

    const guardar = modo === 'guardar' && lectura.errores.length === 0;
    if (guardar) {
      for (const cambio of cambios) await cambio();
      await registrarAuditoria(
        {
          empresaId,
          usuarioId: req.usuarioId,
          accion: 'importar',
          entidad: 'plan_de_cuentas',
          detalle: { archivo: Buffer.from(req.file!.originalname, 'latin1').toString('utf8'), nuevas, actualizadas },
        },
        tx,
      );
    }
    return { nuevas, actualizadas, sinCambios, guardado: guardar };
  });

  res.status(modo === 'guardar' && !resultado.guardado ? 422 : 200).json({
    ...resultado,
    filas: lectura.filas.length,
    errores: lectura.errores,
    columnas: lectura.columnas,
  });
});

// ─── Plan base y edición manual ──────────────────────────────────────────────

/** Carga el plan de cuentas base. Solo si la empresa aún no tiene cuentas. */
rutasCuentas.post('/plan-base', puedeEditar, async (req, res) => {
  const empresaId = req.empresaId!;
  const cargadas = await obtenerDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(2001, ${empresaId})`);
    const [hay] = await tx.select({ id: cuentas.id }).from(cuentas).where(eq(cuentas.empresaId, empresaId)).limit(1);
    if (hay) return null;
    await tx.insert(cuentas).values(PLAN_BASE.map((c) => ({ empresaId, ...c })));
    await registrarAuditoria(
      { empresaId, usuarioId: req.usuarioId, accion: 'cargar_plan_base', entidad: 'plan_de_cuentas', detalle: { cuentas: PLAN_BASE.length } },
      tx,
    );
    return PLAN_BASE.length;
  });
  if (cargadas === null) {
    return res.status(409).json({ error: 'La empresa ya tiene un plan de cuentas. Para cambiarlo, impórtalo desde Excel.' });
  }
  res.status(201).json(await listar(empresaId));
});

rutasCuentas.post('/', puedeEditar, async (req, res) => {
  const datos = validar(cuentaSchema, req.body, res);
  if (!datos) return;
  try {
    const [cuenta] = await obtenerDb()
      .insert(cuentas)
      .values({ empresaId: req.empresaId!, ...datos })
      .returning(columnas);
    await registrarAuditoria({
      empresaId: req.empresaId,
      usuarioId: req.usuarioId,
      accion: 'crear',
      entidad: 'cuenta',
      entidadId: cuenta!.id,
      detalle: { codigo: datos.codigo, nombre: datos.nombre },
    });
    res.status(201).json(cuenta);
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: `Ya existe una cuenta con el código ${datos.codigo}`, campo: 'codigo' });
    throw e;
  }
});

rutasCuentas.put('/:id', puedeEditar, async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Cuenta no válida' });
  const datos = validar(cuentaSchema, req.body, res);
  if (!datos) return;
  if (!datos.imputable) {
    const [usada] = await obtenerDb()
      .select({ id: asientoLineas.id })
      .from(asientoLineas)
      .where(and(eq(asientoLineas.cuentaId, id), eq(asientoLineas.empresaId, req.empresaId!)))
      .limit(1);
    if (usada) {
      return res
        .status(409)
        .json({ error: 'La cuenta tiene movimientos contables, así que debe seguir siendo imputable', campo: 'imputable' });
    }
  }
  try {
    const [cuenta] = await obtenerDb()
      .update(cuentas)
      .set(datos)
      .where(and(eq(cuentas.id, id), eq(cuentas.empresaId, req.empresaId!)))
      .returning(columnas);
    if (!cuenta) return res.status(404).json({ error: 'Cuenta no encontrada' });
    await registrarAuditoria({
      empresaId: req.empresaId,
      usuarioId: req.usuarioId,
      accion: 'editar',
      entidad: 'cuenta',
      entidadId: id,
      detalle: { codigo: datos.codigo, nombre: datos.nombre },
    });
    res.json(cuenta);
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: `Ya existe una cuenta con el código ${datos.codigo}`, campo: 'codigo' });
    throw e;
  }
});

/**
 * Borrar una cuenta. Una cuenta con movimientos contables o elegida en la configuración
 * de la centralización no se puede borrar (la base lo impide); se desactiva en su lugar.
 */
rutasCuentas.delete('/:id', puedeEditar, async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Cuenta no válida' });
  let borrada: { id: number; codigo: string; nombre: string } | undefined;
  try {
    [borrada] = await obtenerDb()
      .delete(cuentas)
      .where(and(eq(cuentas.id, id), eq(cuentas.empresaId, req.empresaId!)))
      .returning({ id: cuentas.id, codigo: cuentas.codigo, nombre: cuentas.nombre });
  } catch (e) {
    if (estaEnUso(e)) {
      return res.status(409).json({
        error: 'La cuenta tiene movimientos contables o está en la configuración contable. Desactívala en vez de borrarla.',
      });
    }
    throw e;
  }
  if (!borrada) return res.status(404).json({ error: 'Cuenta no encontrada' });
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: 'eliminar',
    entidad: 'cuenta',
    entidadId: id,
    detalle: { codigo: borrada.codigo, nombre: borrada.nombre },
  });
  res.status(204).end();
});
