import { Router } from 'express';
import { and, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { terceros } from '../db/schema.ts';
import { esDuplicado } from '../db/errores.ts';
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
import { parsearEntero, parsearSiNo, textoDeCelda } from '../../shared/celdas.ts';
import { terceroSchema, type TerceroNuevo } from '../../shared/maestros.ts';
import { formatearRut, normalizarRut } from '../../shared/rut.ts';

/** Clientes y proveedores de la empresa activa. Todos los roles los ven y los mantienen. */
export const rutasTerceros = Router();

const columnas = {
  id: terceros.id,
  rut: terceros.rut,
  razonSocial: terceros.razonSocial,
  giro: terceros.giro,
  direccion: terceros.direccion,
  comuna: terceros.comuna,
  ciudad: terceros.ciudad,
  email: terceros.email,
  telefono: terceros.telefono,
  esCliente: terceros.esCliente,
  esProveedor: terceros.esProveedor,
  plazoPagoDias: terceros.plazoPagoDias,
  activo: terceros.activo,
};

type Tipo = 'cliente' | 'proveedor' | undefined;
function tipoDe(valor: unknown): Tipo {
  return valor === 'cliente' || valor === 'proveedor' ? valor : undefined;
}

function filtroTipo(tipo: Tipo): SQL | undefined {
  if (tipo === 'cliente') return eq(terceros.esCliente, true);
  if (tipo === 'proveedor') return eq(terceros.esProveedor, true);
  return undefined;
}

async function listar(empresaId: number, tipo: Tipo, buscar?: string) {
  const filtros: (SQL | undefined)[] = [eq(terceros.empresaId, empresaId), filtroTipo(tipo)];
  if (buscar) {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rut = buscar.replace(/[^0-9kK]/g, '');
    filtros.push(
      or(
        ilike(terceros.razonSocial, patron),
        rut.length >= 3 ? ilike(sql`replace(${terceros.rut}, '-', '')`, `%${rut}%`) : undefined,
      ),
    );
  }
  return obtenerDb()
    .select(columnas)
    .from(terceros)
    .where(and(...filtros))
    .orderBy(terceros.razonSocial)
    .limit(2000);
}

rutasTerceros.get('/', async (req, res) => {
  const buscar = typeof req.query.buscar === 'string' ? req.query.buscar.trim().slice(0, 100) : undefined;
  res.json(await listar(req.empresaId!, tipoDe(req.query.tipo), buscar || undefined));
});

// ─── Excel ───────────────────────────────────────────────────────────────────

const COLUMNAS_EXCEL = [
  { titulo: 'RUT', ancho: 14 },
  { titulo: 'Razón social', ancho: 36 },
  { titulo: 'Giro', ancho: 30 },
  { titulo: 'Dirección', ancho: 30 },
  { titulo: 'Comuna', ancho: 16 },
  { titulo: 'Ciudad', ancho: 16 },
  { titulo: 'Email', ancho: 26 },
  { titulo: 'Teléfono', ancho: 14 },
  { titulo: 'Cliente', ancho: 9 },
  { titulo: 'Proveedor', ancho: 11 },
  { titulo: 'Plazo de pago (días)', ancho: 12 },
];

const siNo = (v: boolean) => (v ? 'Sí' : 'No');

rutasTerceros.get('/plantilla', async (_req, res) => {
  const ejemplo = [
    ['76.086.428-5', 'Comercial Ejemplo SpA', 'Venta al por menor', 'Av. Siempre Viva 123', 'Providencia', 'Santiago', 'contacto@ejemplo.cl', '+56 2 2345 6789', 'Sí', 'No', 30],
  ];
  enviarXlsx(res, 'plantilla-clientes-proveedores.xlsx', await crearXlsx('Clientes y proveedores', COLUMNAS_EXCEL, ejemplo));
});

rutasTerceros.get('/exportar', async (req, res) => {
  const tipo = tipoDe(req.query.tipo);
  const filas = (await listar(req.empresaId!, tipo)).map((t) => [
    formatearRut(t.rut),
    t.razonSocial,
    t.giro,
    t.direccion,
    t.comuna,
    t.ciudad,
    t.email,
    t.telefono,
    siNo(t.esCliente),
    siNo(t.esProveedor),
    t.plazoPagoDias,
  ]);
  const nombre = tipo === 'cliente' ? 'clientes' : tipo === 'proveedor' ? 'proveedores' : 'clientes-y-proveedores';
  enviarXlsx(res, `${nombre}-${hoyEnChile()}.xlsx`, await crearXlsx('Clientes y proveedores', COLUMNAS_EXCEL, filas));
});

type CampoTercero =
  | 'rut'
  | 'razonSocial'
  | 'giro'
  | 'direccion'
  | 'comuna'
  | 'ciudad'
  | 'email'
  | 'telefono'
  | 'esCliente'
  | 'esProveedor'
  | 'plazoPagoDias';

function definicionTerceros(como: Tipo): DefinicionImportacion<CampoTercero, TerceroNuevo> {
  return {
    campos: {
      rut: { titulos: ['rut', 'r.u.t.', 'rut cliente', 'rut proveedor'], obligatorio: true },
      razonSocial: { titulos: ['razon social', 'nombre', 'nombre o razon social'], obligatorio: true },
      giro: { titulos: ['giro', 'actividad'], obligatorio: false },
      direccion: { titulos: ['direccion', 'domicilio'], obligatorio: false },
      comuna: { titulos: ['comuna'], obligatorio: false },
      ciudad: { titulos: ['ciudad'], obligatorio: false },
      email: { titulos: ['email', 'correo', 'e-mail', 'correo electronico'], obligatorio: false },
      telefono: { titulos: ['telefono', 'fono', 'celular'], obligatorio: false },
      esCliente: { titulos: ['cliente', 'es cliente', 'cliente (si/no)'], obligatorio: false },
      esProveedor: { titulos: ['proveedor', 'es proveedor', 'proveedor (si/no)'], obligatorio: false },
      plazoPagoDias: { titulos: ['plazo de pago (dias)', 'plazo de pago', 'plazo', 'dias de pago', 'plazo (dias)'], obligatorio: false },
    },
    leerFila(celda) {
      const esCliente = parsearSiNo(celda('esCliente'), como === 'cliente');
      const esProveedor = parsearSiNo(celda('esProveedor'), como === 'proveedor');
      if (esCliente === null || esProveedor === null) return { error: 'En Cliente y Proveedor escribe Sí o No' };
      const plazo = parsearEntero(celda('plazoPagoDias'));
      if (plazo === null) return { error: 'El plazo de pago va en días, como número entero' };
      const r = terceroSchema.safeParse({
        rut: textoDeCelda(celda('rut')),
        razonSocial: textoDeCelda(celda('razonSocial')),
        giro: textoDeCelda(celda('giro')),
        direccion: textoDeCelda(celda('direccion')),
        comuna: textoDeCelda(celda('comuna')),
        ciudad: textoDeCelda(celda('ciudad')),
        email: textoDeCelda(celda('email')),
        telefono: textoDeCelda(celda('telefono')),
        esCliente,
        esProveedor,
        plazoPagoDias: plazo,
      });
      if (!r.success) return { error: primerError(r.error.issues) };
      return { dato: { ...r.data, rut: normalizarRut(r.data.rut) } };
    },
    clave: (d) => d.rut,
    nombreClave: 'El RUT',
  };
}

/**
 * Importa clientes y proveedores desde Excel, por RUT. Con como=cliente o como=proveedor,
 * las filas sin columna Cliente/Proveedor se marcan así. Una importación nunca quita
 * la marca de cliente o proveedor que ya tenía alguien.
 */
rutasTerceros.post('/importar', recibirExcel, async (req, res) => {
  const lectura = await leerImportacion(req.file!.buffer, definicionTerceros(tipoDe(req.query.como)));
  if (!lectura.ok) return res.status(400).json({ error: lectura.error });
  const modo = modoImportacion(req);
  const empresaId = req.empresaId!;

  const resultado = await obtenerDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(2002, ${empresaId})`);
    const existentes = new Map(
      (await tx.select(columnas).from(terceros).where(eq(terceros.empresaId, empresaId))).map((t) => [t.rut, t]),
    );
    let nuevas = 0;
    let actualizadas = 0;
    let sinCambios = 0;
    const cambios: (() => Promise<unknown>)[] = [];
    const traeColumna = (c: CampoTercero) => lectura.columnas.includes(c);

    for (const { dato } of lectura.filas) {
      const actual = existentes.get(dato.rut);
      if (!actual) {
        nuevas++;
        cambios.push(() => tx.insert(terceros).values({ empresaId, ...dato }));
        continue;
      }
      // Solo se actualiza lo que trae el Excel, y las marcas se suman.
      const nuevo = {
        razonSocial: dato.razonSocial,
        giro: traeColumna('giro') ? dato.giro : actual.giro,
        direccion: traeColumna('direccion') ? dato.direccion : actual.direccion,
        comuna: traeColumna('comuna') ? dato.comuna : actual.comuna,
        ciudad: traeColumna('ciudad') ? dato.ciudad : actual.ciudad,
        email: traeColumna('email') ? dato.email : actual.email,
        telefono: traeColumna('telefono') ? dato.telefono : actual.telefono,
        esCliente: actual.esCliente || dato.esCliente,
        esProveedor: actual.esProveedor || dato.esProveedor,
        plazoPagoDias: traeColumna('plazoPagoDias') ? dato.plazoPagoDias : actual.plazoPagoDias,
      };
      const igual = (Object.keys(nuevo) as (keyof typeof nuevo)[]).every((k) => nuevo[k] === actual[k]);
      if (igual) {
        sinCambios++;
        continue;
      }
      actualizadas++;
      cambios.push(() => tx.update(terceros).set(nuevo).where(eq(terceros.id, actual.id)));
    }

    const guardar = modo === 'guardar' && lectura.errores.length === 0;
    if (guardar) {
      for (const cambio of cambios) await cambio();
      await registrarAuditoria(
        {
          empresaId,
          usuarioId: req.usuarioId,
          accion: 'importar',
          entidad: 'terceros',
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

// ─── Ficha ───────────────────────────────────────────────────────────────────

rutasTerceros.get('/:id', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Registro no válido' });
  const [tercero] = await obtenerDb()
    .select(columnas)
    .from(terceros)
    .where(and(eq(terceros.id, id), eq(terceros.empresaId, req.empresaId!)));
  if (!tercero) return res.status(404).json({ error: 'No encontrado' });
  res.json(tercero);
});

rutasTerceros.post('/', async (req, res) => {
  const datos = validar(terceroSchema, req.body, res);
  if (!datos) return;
  const rut = normalizarRut(datos.rut);
  try {
    const [tercero] = await obtenerDb()
      .insert(terceros)
      .values({ empresaId: req.empresaId!, ...datos, rut })
      .returning(columnas);
    await registrarAuditoria({
      empresaId: req.empresaId,
      usuarioId: req.usuarioId,
      accion: 'crear',
      entidad: 'tercero',
      entidadId: tercero!.id,
      detalle: { rut, razonSocial: datos.razonSocial },
    });
    res.status(201).json(tercero);
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: `Ya existe un registro con el RUT ${formatearRut(rut)}`, campo: 'rut' });
    throw e;
  }
});

rutasTerceros.put('/:id', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Registro no válido' });
  const datos = validar(terceroSchema, req.body, res);
  if (!datos) return;
  const rut = normalizarRut(datos.rut);
  try {
    const [tercero] = await obtenerDb()
      .update(terceros)
      .set({ ...datos, rut })
      .where(and(eq(terceros.id, id), eq(terceros.empresaId, req.empresaId!)))
      .returning(columnas);
    if (!tercero) return res.status(404).json({ error: 'No encontrado' });
    await registrarAuditoria({
      empresaId: req.empresaId,
      usuarioId: req.usuarioId,
      accion: 'editar',
      entidad: 'tercero',
      entidadId: id,
      detalle: { rut, razonSocial: datos.razonSocial },
    });
    res.json(tercero);
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: `Ya existe un registro con el RUT ${formatearRut(rut)}`, campo: 'rut' });
    throw e;
  }
});
