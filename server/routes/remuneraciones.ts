import { Router, type Response } from 'express';
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { obtenerDb, type Db } from '../db/index.ts';
import { contratos, documentos, liquidaciones, parametrosRemuneracion, trabajadores } from '../db/schema.ts';
import { esDuplicado } from '../db/errores.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { enviarArchivo, enviarDocumento, guardarDocumento } from '../services/documentos.ts';
import { crearXlsx, enviarXlsx } from '../services/excel.ts';
import { obtenerEmpresa, obtenerTrabajador, saldoVacaciones, type Contrato, type Empresa, type Trabajador } from '../services/rrhh.ts';
import { archivoLre, archivoPrevired, type Archivo, type FilaPrevisional } from '../services/previsionales.ts';
import {
  calcular,
  columnasDeCalculo,
  contratoDelPeriodo,
  liquidacionesDelPeriodo,
  parametrosDelPeriodo,
  pdfFiniquito,
  pdfLiquidacion,
  type Liquidacion,
} from '../services/remuneraciones.ts';
import { PREFIJO_PRIVADO } from './rrhh.ts';
import { idDeRuta, validar } from '../validar.ts';
import { limitesPeriodo, nombrePeriodo } from '../../shared/contabilidad.ts';
import { formatearRut } from '../../shared/rut.ts';
import { causalTermino, NOMBRE_AFP, NOMBRE_SALUD, nombreCompleto } from '../../shared/rrhh.ts';
import {
  calcularFiniquito,
  diasDelMes,
  finiquitoSchema,
  liquidacionSchema,
  topeGratificacion,
  NOMBRE_ESTADO_LIQUIDACION,
  parametrosSchema,
  REFERENCIA,
  type DatosLiquidacion,
  type Parametros,
} from '../../shared/remuneraciones.ts';

/** Remuneraciones: parámetros del mes, liquidaciones de sueldo y libro de remuneraciones. Administrador y RR.HH. */
export const rutasRemuneraciones = Router();

/** Bloqueo por empresa y mes, para que dos personas no generen ni emitan a la vez. */
const BLOQUEO_REMUNERACIONES = 3006;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;

function periodoDeRuta(valor: unknown, res: Response): string | null {
  if (typeof valor !== 'string' || !PERIODO.test(valor)) {
    res.status(400).json({ error: 'El mes va como aaaa-mm' });
    return null;
  }
  return valor;
}

function numeroPeriodo(periodo: string): number {
  return Number(periodo.replace('-', ''));
}

async function bloquear(tx: Tx, empresaId: number, periodo: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(${BLOQUEO_REMUNERACIONES}, ${empresaId * 1_000_000 + numeroPeriodo(periodo)})`);
}

const SIN_PARAMETROS = 'Guarda primero los parámetros del mes (UF, UTM, tasas). Revísalos con los indicadores de Previred.';

// ─── Parámetros del mes ──────────────────────────────────────────────────────

rutasRemuneraciones.get('/parametros/:periodo', async (req, res) => {
  const periodo = periodoDeRuta(req.params.periodo, res);
  if (!periodo) return;
  res.json({ periodo, ...(await parametrosDelPeriodo(obtenerDb(), req.empresaId!, periodo)), referencia: REFERENCIA.fuente });
});

/** Guarda los parámetros y vuelve a calcular los borradores del mes. Las emitidas no cambian. */
rutasRemuneraciones.put('/parametros/:periodo', async (req, res) => {
  const periodo = periodoDeRuta(req.params.periodo, res);
  if (!periodo) return;
  const valores = validar(parametrosSchema, req.body, res);
  if (!valores) return;
  const empresaId = req.empresaId!;
  const recalculadas = await obtenerDb().transaction(async (tx) => {
    await bloquear(tx, empresaId, periodo);
    await tx
      .insert(parametrosRemuneracion)
      .values({ empresaId, periodo, valores, actualizadoPor: req.usuarioId })
      .onConflictDoUpdate({
        target: [parametrosRemuneracion.empresaId, parametrosRemuneracion.periodo],
        set: { valores, actualizadoPor: req.usuarioId, actualizadoEn: new Date() },
      });
    const borradores = await tx
      .select()
      .from(liquidaciones)
      .where(and(eq(liquidaciones.empresaId, empresaId), eq(liquidaciones.periodo, periodo), eq(liquidaciones.estado, 'borrador')));
    for (const l of borradores) await recalcular(tx, l, l, valores);
    await registrarAuditoria({ empresaId, usuarioId: req.usuarioId, accion: 'editar', entidad: 'parametros_remuneracion', entidadId: periodo }, tx);
    return borradores.length;
  });
  res.json({ recalculadas });
});

// ─── El mes ──────────────────────────────────────────────────────────────────

/** Trabajadores que estuvieron contratados en algún día del mes. */
function trabajadoresDelPeriodo(db: Pick<Db, 'select'>, empresaId: number, periodo: string) {
  const { desde, hasta } = limitesPeriodo(periodo);
  return db
    .select()
    .from(trabajadores)
    .where(
      and(
        eq(trabajadores.empresaId, empresaId),
        lte(trabajadores.fechaIngreso, hasta),
        or(isNull(trabajadores.fechaTermino), gte(trabajadores.fechaTermino, desde)),
      ),
    )
    .orderBy(asc(trabajadores.apellidoPaterno), asc(trabajadores.nombres));
}

/** Días del mes que cubren a la vez la ficha y el contrato. */
function diasSugeridos(t: Trabajador, c: Contrato, periodo: string): number {
  const inicio = t.fechaIngreso > c.fechaInicio ? t.fechaIngreso : c.fechaInicio;
  const fines = [t.fechaTermino, c.fechaTermino].filter((f): f is string => !!f).sort();
  return diasDelMes(periodo, inicio, fines[0] ?? null);
}

function vistaLiquidacion(l: Liquidacion) {
  return {
    id: l.id,
    estado: l.estado,
    diasTrabajados: l.diasTrabajados,
    horasExtra: l.horasExtra,
    bonos: l.bonos,
    descuentos: l.descuentos,
    calculo: l.calculo,
    documentoId: l.documentoId,
    emitidaEn: l.emitidaEn,
  };
}

rutasRemuneraciones.get('/periodos/:periodo', async (req, res) => {
  const periodo = periodoDeRuta(req.params.periodo, res);
  if (!periodo) return;
  const db = obtenerDb();
  const empresaId = req.empresaId!;
  const [parametros, lista, liqs] = await Promise.all([
    parametrosDelPeriodo(db, empresaId, periodo),
    trabajadoresDelPeriodo(db, empresaId, periodo),
    liquidacionesDelPeriodo(db, empresaId, periodo),
  ]);
  // También los que tienen liquidación aunque hoy no calcen con las fechas de la ficha.
  const faltantes = liqs.filter((l) => !lista.some((t) => t.id === l.trabajadorId)).map((l) => l.trabajadorId);
  if (faltantes.length) {
    lista.push(...(await db.select().from(trabajadores).where(and(eq(trabajadores.empresaId, empresaId), inArray(trabajadores.id, faltantes)))));
  }
  const filas = await Promise.all(
    lista.map(async (t) => {
      const c = await contratoDelPeriodo(db, t, periodo);
      const l = liqs.find((x) => x.trabajadorId === t.id);
      return {
        trabajador: { id: t.id, rut: t.rut, nombre: nombreCompleto(t), cargo: t.cargo, estado: t.estado },
        contrato: c ? { id: c.id, tipo: c.tipo, sueldoBase: c.sueldoBase, cargo: c.cargo } : null,
        diasSugeridos: c ? diasSugeridos(t, c, periodo) : 0,
        liquidacion: l ? vistaLiquidacion(l) : null,
      };
    }),
  );
  const sumar = (campo: keyof typeof liqs[number] & ('totalHaberes' | 'cotizacionesTrabajador' | 'impuesto' | 'otrosDescuentos' | 'liquido' | 'aportesEmpleador' | 'asignacionFamiliar' | 'totalImponible')) =>
    liqs.reduce((s, l) => s + l[campo], 0);
  res.json({
    periodo,
    parametros: { guardados: parametros.guardados, origen: parametros.origen },
    filas,
    totales: {
      liquidaciones: liqs.length,
      emitidas: liqs.filter((l) => l.estado === 'emitida').length,
      totalImponible: sumar('totalImponible'),
      totalHaberes: sumar('totalHaberes'),
      cotizacionesTrabajador: sumar('cotizacionesTrabajador'),
      impuesto: sumar('impuesto'),
      otrosDescuentos: sumar('otrosDescuentos'),
      liquido: sumar('liquido'),
      aportesEmpleador: sumar('aportesEmpleador'),
      costoEmpresa: liqs.reduce((s, l) => s + l.calculo.costoEmpresa, 0),
    },
  });
});

/** Crea un borrador para cada trabajador con contrato en el mes que todavía no tenga liquidación. */
rutasRemuneraciones.post('/periodos/:periodo/generar', async (req, res) => {
  const periodo = periodoDeRuta(req.params.periodo, res);
  if (!periodo) return;
  const empresaId = req.empresaId!;
  const resultado = await obtenerDb().transaction(async (tx) => {
    await bloquear(tx, empresaId, periodo);
    const p = await parametrosDelPeriodo(tx, empresaId, periodo);
    if (!p.guardados) return null;
    const existentes = new Set((await liquidacionesDelPeriodo(tx, empresaId, periodo)).map((l) => l.trabajadorId));
    let creadas = 0;
    const sinContrato: string[] = [];
    for (const t of await trabajadoresDelPeriodo(tx, empresaId, periodo)) {
      if (existentes.has(t.id)) continue;
      const c = await contratoDelPeriodo(tx, t, periodo);
      if (!c) {
        sinContrato.push(nombreCompleto(t));
        continue;
      }
      const dias = diasSugeridos(t, c, periodo);
      if (dias === 0) continue;
      await insertarBorrador(tx, req.usuarioId!, t, c, periodo, { diasTrabajados: dias, horasExtra: 0, bonos: [], descuentos: [] }, p.valores);
      creadas++;
    }
    if (creadas) {
      await registrarAuditoria({ empresaId, usuarioId: req.usuarioId, accion: 'generar', entidad: 'liquidaciones', entidadId: periodo, detalle: { creadas } }, tx);
    }
    return { creadas, sinContrato };
  });
  if (!resultado) return res.status(409).json({ error: SIN_PARAMETROS });
  res.json(resultado);
});

async function insertarBorrador(
  tx: Tx,
  usuarioId: number,
  t: Trabajador,
  c: Contrato,
  periodo: string,
  datos: DatosLiquidacion,
  p: Parametros,
) {
  const [fila] = await tx
    .insert(liquidaciones)
    .values({
      empresaId: t.empresaId,
      trabajadorId: t.id,
      contratoId: c.id,
      periodo,
      estado: 'borrador',
      ...datos,
      parametros: p,
      ...columnasDeCalculo(calcular(t, c, datos, p)),
      creadoPor: usuarioId,
    })
    .returning();
  return fila!;
}

/** Vuelve a calcular con la ficha y el contrato de hoy. */
async function recalcular(tx: Tx, l: Liquidacion, datos: DatosLiquidacion, p: Parametros, extra: Partial<Liquidacion> = {}) {
  const t = (await obtenerTrabajador(tx, l.empresaId, l.trabajadorId))!;
  const c = (await contratoDelPeriodo(tx, t, l.periodo)) ?? null;
  if (!c) return null;
  const [fila] = await tx
    .update(liquidaciones)
    .set({
      contratoId: c.id,
      diasTrabajados: datos.diasTrabajados,
      horasExtra: datos.horasExtra,
      bonos: datos.bonos,
      descuentos: datos.descuentos,
      parametros: p,
      ...columnasDeCalculo(calcular(t, c, datos, p)),
      ...extra,
    })
    .where(eq(liquidaciones.id, l.id))
    .returning();
  return { liquidacion: fila!, trabajador: t, contrato: c };
}

// ─── Una liquidación ─────────────────────────────────────────────────────────

const nuevaLiquidacionSchema = liquidacionSchema.extend({
  trabajadorId: z.number().int().positive(),
  periodo: z.string().regex(PERIODO, 'El mes va como aaaa-mm'),
});

rutasRemuneraciones.post('/liquidaciones', async (req, res) => {
  const datos = validar(nuevaLiquidacionSchema, req.body, res);
  if (!datos) return;
  const { trabajadorId, periodo, ...resto } = datos;
  const empresaId = req.empresaId!;
  try {
    const resultado = await obtenerDb().transaction(async (tx) => {
      await bloquear(tx, empresaId, periodo);
      const t = await obtenerTrabajador(tx, empresaId, trabajadorId);
      if (!t) return { estado: 404, error: 'Trabajador no encontrado' } as const;
      const c = await contratoDelPeriodo(tx, t, periodo);
      if (!c) return { estado: 409, error: `${nombreCompleto(t)} no tiene un contrato vigente en ${nombrePeriodo(periodo)}` } as const;
      const p = await parametrosDelPeriodo(tx, empresaId, periodo);
      if (!p.guardados) return { estado: 409, error: SIN_PARAMETROS } as const;
      const l = await insertarBorrador(tx, req.usuarioId!, t, c, periodo, resto, p.valores);
      await registrarAuditoria({ empresaId, usuarioId: req.usuarioId, accion: 'crear', entidad: 'liquidacion', entidadId: l.id }, tx);
      return { estado: 201, liquidacion: l } as const;
    });
    if ('error' in resultado) return res.status(resultado.estado).json({ error: resultado.error });
    res.status(201).json(vistaLiquidacion(resultado.liquidacion));
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: 'Ese trabajador ya tiene liquidación en ese mes' });
    throw e;
  }
});

async function liquidacionDeRuta(empresaId: number, valor: unknown, res: Response): Promise<Liquidacion | null> {
  const id = idDeRuta(valor);
  const [l] = id ? await obtenerDb().select().from(liquidaciones).where(and(eq(liquidaciones.id, id), eq(liquidaciones.empresaId, empresaId))) : [];
  if (!l) {
    res.status(404).json({ error: 'Liquidación no encontrada' });
    return null;
  }
  return l;
}

const SOLO_BORRADOR = 'Solo se cambian los borradores. Anula la liquidación emitida y haz una nueva.';

rutasRemuneraciones.get('/liquidaciones/:id', async (req, res) => {
  const l = await liquidacionDeRuta(req.empresaId!, req.params.id, res);
  if (!l) return;
  res.json({ ...vistaLiquidacion(l), periodo: l.periodo, trabajadorId: l.trabajadorId, parametros: l.parametros, motivoAnulacion: l.motivoAnulacion });
});

rutasRemuneraciones.put('/liquidaciones/:id', async (req, res) => {
  const l = await liquidacionDeRuta(req.empresaId!, req.params.id, res);
  if (!l) return;
  const datos = validar(liquidacionSchema, req.body, res);
  if (!datos) return;
  const resultado = await obtenerDb().transaction(async (tx) => {
    await bloquear(tx, l.empresaId, l.periodo);
    const [actual] = await tx.select().from(liquidaciones).where(eq(liquidaciones.id, l.id));
    if (actual?.estado !== 'borrador') return { estado: 409, error: SOLO_BORRADOR } as const;
    const p = await parametrosDelPeriodo(tx, l.empresaId, l.periodo);
    if (!p.guardados) return { estado: 409, error: SIN_PARAMETROS } as const;
    const hecho = await recalcular(tx, actual, datos, p.valores);
    if (!hecho) return { estado: 409, error: `El trabajador no tiene un contrato vigente en ${nombrePeriodo(l.periodo)}` } as const;
    await registrarAuditoria({ empresaId: l.empresaId, usuarioId: req.usuarioId, accion: 'editar', entidad: 'liquidacion', entidadId: l.id }, tx);
    return { estado: 200, liquidacion: hecho.liquidacion } as const;
  });
  if ('error' in resultado) return res.status(resultado.estado).json({ error: resultado.error });
  res.json(vistaLiquidacion(resultado.liquidacion));
});

rutasRemuneraciones.delete('/liquidaciones/:id', async (req, res) => {
  const l = await liquidacionDeRuta(req.empresaId!, req.params.id, res);
  if (!l) return;
  const [borrada] = await obtenerDb()
    .delete(liquidaciones)
    .where(and(eq(liquidaciones.id, l.id), eq(liquidaciones.estado, 'borrador')))
    .returning({ id: liquidaciones.id });
  if (!borrada) return res.status(409).json({ error: 'Solo se eliminan los borradores. Las emitidas se anulan.' });
  await registrarAuditoria({ empresaId: l.empresaId, usuarioId: req.usuarioId, accion: 'eliminar', entidad: 'liquidacion', entidadId: l.id });
  res.status(204).end();
});

/**
 * Emite: recalcula con lo de hoy, guarda el PDF en los documentos del trabajador (lo ve en su
 * portal) y la deja fija. Devuelve null si ya no era borrador.
 */
async function emitir(tx: Tx, empresa: Empresa, l: Liquidacion, usuarioId: number, p: Parametros) {
  const emitidaEn = new Date();
  const hecho = await recalcular(tx, l, l, p, { estado: 'emitida', emitidaPor: usuarioId, emitidaEn });
  if (!hecho) return null;
  const { liquidacion, trabajador, contrato } = hecho;
  const pdf = await pdfLiquidacion(empresa, trabajador, contrato, liquidacion);
  const documentoId = await guardarDocumento(tx, {
    empresaId: l.empresaId,
    usuarioId,
    nombre: `liquidacion-${l.periodo}-${trabajador.rut}.pdf`,
    tipoMime: 'application/pdf',
    contenido: pdf,
    categoria: 'liquidacion',
    descripcion: `Liquidación de sueldo de ${nombrePeriodo(l.periodo)}`,
    entidad: 'trabajador',
    entidadId: String(trabajador.id),
  });
  await tx.update(liquidaciones).set({ documentoId }).where(eq(liquidaciones.id, l.id));
  await registrarAuditoria({ empresaId: l.empresaId, usuarioId, accion: 'emitir', entidad: 'liquidacion', entidadId: l.id }, tx);
  return { ...liquidacion, documentoId };
}

rutasRemuneraciones.post('/liquidaciones/:id/emitir', async (req, res) => {
  const l = await liquidacionDeRuta(req.empresaId!, req.params.id, res);
  if (!l) return;
  const db = obtenerDb();
  const empresa = await obtenerEmpresa(db, l.empresaId);
  const resultado = await db.transaction(async (tx) => {
    await bloquear(tx, l.empresaId, l.periodo);
    const [actual] = await tx.select().from(liquidaciones).where(eq(liquidaciones.id, l.id));
    if (actual?.estado !== 'borrador') return { estado: 409, error: 'Esta liquidación ya no es un borrador' } as const;
    const p = await parametrosDelPeriodo(tx, l.empresaId, l.periodo);
    if (!p.guardados) return { estado: 409, error: SIN_PARAMETROS } as const;
    const emitida = await emitir(tx, empresa, actual, req.usuarioId!, p.valores);
    if (!emitida) return { estado: 409, error: `El trabajador no tiene un contrato vigente en ${nombrePeriodo(l.periodo)}` } as const;
    return { estado: 200, liquidacion: emitida } as const;
  });
  if ('error' in resultado) return res.status(resultado.estado).json({ error: resultado.error });
  res.json(vistaLiquidacion(resultado.liquidacion));
});

/** Emite todos los borradores del mes. */
rutasRemuneraciones.post('/periodos/:periodo/emitir', async (req, res) => {
  const periodo = periodoDeRuta(req.params.periodo, res);
  if (!periodo) return;
  const empresaId = req.empresaId!;
  const db = obtenerDb();
  const empresa = await obtenerEmpresa(db, empresaId);
  const resultado = await db.transaction(async (tx) => {
    await bloquear(tx, empresaId, periodo);
    const p = await parametrosDelPeriodo(tx, empresaId, periodo);
    if (!p.guardados) return null;
    const borradores = await tx
      .select()
      .from(liquidaciones)
      .where(and(eq(liquidaciones.empresaId, empresaId), eq(liquidaciones.periodo, periodo), eq(liquidaciones.estado, 'borrador')));
    let emitidas = 0;
    const sinContrato: number[] = [];
    for (const l of borradores) {
      if (await emitir(tx, empresa, l, req.usuarioId!, p.valores)) emitidas++;
      else sinContrato.push(l.id);
    }
    return { emitidas, sinContrato };
  });
  if (!resultado) return res.status(409).json({ error: SIN_PARAMETROS });
  res.json(resultado);
});

const anulacionSchema = z.object({ motivo: z.string().trim().min(3, 'Escribe el motivo').max(200) });

/** Anula una emitida: deja de verse en el portal del trabajador y sale de la centralización. */
rutasRemuneraciones.post('/liquidaciones/:id/anular', async (req, res) => {
  const l = await liquidacionDeRuta(req.empresaId!, req.params.id, res);
  if (!l) return;
  const datos = validar(anulacionSchema, req.body, res);
  if (!datos) return;
  const ok = await obtenerDb().transaction(async (tx) => {
    await bloquear(tx, l.empresaId, l.periodo);
    const [anulada] = await tx
      .update(liquidaciones)
      .set({ estado: 'anulada', motivoAnulacion: datos.motivo })
      .where(and(eq(liquidaciones.id, l.id), eq(liquidaciones.estado, 'emitida')))
      .returning({ documentoId: liquidaciones.documentoId });
    if (!anulada) return false;
    if (anulada.documentoId) {
      await tx
        .update(documentos)
        .set({
          categoria: `${PREFIJO_PRIVADO}liquidacion`,
          descripcion: `Liquidación de sueldo de ${nombrePeriodo(l.periodo)} (anulada: ${datos.motivo})`.slice(0, 500),
        })
        .where(eq(documentos.id, anulada.documentoId));
    }
    await registrarAuditoria(
      { empresaId: l.empresaId, usuarioId: req.usuarioId, accion: 'anular', entidad: 'liquidacion', entidadId: l.id, detalle: { motivo: datos.motivo } },
      tx,
    );
    return true;
  });
  if (!ok) return res.status(409).json({ error: 'Solo se anulan las liquidaciones emitidas. Los borradores se eliminan.' });
  res.json({ ok: true });
});

/** PDF: el emitido tal como se guardó, o uno calculado al vuelo para revisar. */
rutasRemuneraciones.get('/liquidaciones/:id/pdf', async (req, res) => {
  const l = await liquidacionDeRuta(req.empresaId!, req.params.id, res);
  if (!l) return;
  const db = obtenerDb();
  if (l.estado === 'emitida' && l.documentoId) {
    return enviarDocumento(db, res, l.empresaId, l.documentoId, { entidad: 'trabajador', entidadId: String(l.trabajadorId) });
  }
  const t = (await obtenerTrabajador(db, l.empresaId, l.trabajadorId))!;
  const c = (await contratoDelPeriodo(db, t, l.periodo)) ?? null;
  if (!c) return res.status(409).json({ error: `El trabajador no tiene un contrato vigente en ${nombrePeriodo(l.periodo)}` });
  const pdf = await pdfLiquidacion(await obtenerEmpresa(db, l.empresaId), t, c, l);
  enviarArchivo(res, `liquidacion-${l.periodo}-${t.rut}-${l.estado}.pdf`, 'application/pdf', pdf);
});

// ─── Libro de remuneraciones ─────────────────────────────────────────────────

rutasRemuneraciones.get('/periodos/:periodo/excel', async (req, res) => {
  const periodo = periodoDeRuta(req.params.periodo, res);
  if (!periodo) return;
  const db = obtenerDb();
  const empresaId = req.empresaId!;
  const liqs = await liquidacionesDelPeriodo(db, empresaId, periodo);
  const fichas = liqs.length
    ? await db.select().from(trabajadores).where(and(eq(trabajadores.empresaId, empresaId), inArray(trabajadores.id, liqs.map((l) => l.trabajadorId))))
    : [];
  const pesos = '#,##0';
  const filas = liqs
    .map((l) => ({ l, t: fichas.find((f) => f.id === l.trabajadorId)! }))
    .sort((a, b) => nombreCompleto(a.t).localeCompare(nombreCompleto(b.t), 'es'))
    .map(({ l, t }) => {
      const c = l.calculo;
      return [
        formatearRut(t.rut),
        nombreCompleto(t),
        NOMBRE_ESTADO_LIQUIDACION[l.estado],
        l.diasTrabajados,
        t.afp ? NOMBRE_AFP[t.afp] : '',
        NOMBRE_SALUD[t.salud],
        c.montos.sueldo,
        c.montos.gratificacion,
        c.montos.horasExtra,
        c.totalImponible,
        c.totalNoImponible,
        c.totalHaberes,
        c.montos.afp,
        c.montos.salud + c.montos.adicionalIsapre,
        c.montos.afcTrabajador,
        c.impuesto,
        c.totalOtrosDescuentos,
        c.liquido,
        c.totalAportes,
        c.costoEmpresa,
      ];
    });
  const columnas = [
    { titulo: 'RUT', ancho: 13 },
    { titulo: 'Nombre', ancho: 32 },
    { titulo: 'Estado', ancho: 10 },
    { titulo: 'Días', ancho: 6 },
    { titulo: 'AFP', ancho: 12 },
    { titulo: 'Salud', ancho: 9 },
    { titulo: 'Sueldo base', formato: pesos },
    { titulo: 'Gratificación', formato: pesos },
    { titulo: 'Horas extra', formato: pesos },
    { titulo: 'Total imponible', formato: pesos },
    { titulo: 'No imponible', formato: pesos },
    { titulo: 'Total haberes', formato: pesos },
    { titulo: 'AFP trabajador', formato: pesos },
    { titulo: 'Salud', formato: pesos },
    { titulo: 'Cesantía trabajador', formato: pesos },
    { titulo: 'Impuesto único', formato: pesos },
    { titulo: 'Otros descuentos', formato: pesos },
    { titulo: 'Líquido', formato: pesos },
    { titulo: 'Aportes empleador', formato: pesos },
    { titulo: 'Costo empresa', formato: pesos },
  ];
  const total = (i: number) => filas.reduce((s, f) => s + (f[i] as number), 0);
  if (filas.length) {
    filas.push(['', 'TOTAL', '', '', '', '', ...Array.from({ length: 14 }, (_, k) => total(k + 6))]);
  }
  const buffer = await crearXlsx(`Remuneraciones ${periodo}`, columnas, filas);
  enviarXlsx(res, `libro-remuneraciones-${periodo}.xlsx`, buffer);
});


// ─── Previred y Libro de Remuneraciones Electrónico ──────────────────────────

/** Liquidaciones emitidas del mes, con la ficha y el contrato de cada una, ordenadas por nombre. */
async function filasPrevisionales(db: Db, empresaId: number, periodo: string): Promise<FilaPrevisional[]> {
  const liqs = (await liquidacionesDelPeriodo(db, empresaId, periodo)).filter((l) => l.estado === 'emitida');
  if (!liqs.length) return [];
  const fichas = await db.select().from(trabajadores).where(and(eq(trabajadores.empresaId, empresaId), inArray(trabajadores.id, liqs.map((l) => l.trabajadorId))));
  const contr = await db.select().from(contratos).where(and(eq(contratos.empresaId, empresaId), inArray(contratos.id, liqs.map((l) => l.contratoId))));
  return liqs
    .map((l) => ({ l, t: fichas.find((f) => f.id === l.trabajadorId)!, c: contr.find((c) => c.id === l.contratoId)! }))
    .sort((a, b) => nombreCompleto(a.t).localeCompare(nombreCompleto(b.t), 'es'));
}

async function enviarDeclaracion(
  req: Parameters<Parameters<typeof rutasRemuneraciones.get>[1]>[0],
  res: Response,
  armar: (periodo: string, filas: FilaPrevisional[], p: Parametros) => Archivo,
  nombre: (rut: string, aaaamm: string) => string,
) {
  const periodo = periodoDeRuta(req.params.periodo, res);
  if (!periodo) return;
  const db = obtenerDb();
  const empresaId = req.empresaId!;
  const filas = await filasPrevisionales(db, empresaId, periodo);
  if (!filas.length) return res.status(409).json({ error: `No hay liquidaciones emitidas en ${nombrePeriodo(periodo)}. El archivo se arma con las emitidas.` });
  const p = await parametrosDelPeriodo(db, empresaId, periodo);
  const archivo = armar(periodo, filas, p.valores);
  if (archivo.errores.length) {
    return res.status(422).json({ error: 'Corrige estos datos antes de generar el archivo', errores: archivo.errores });
  }
  const empresa = await obtenerEmpresa(db, empresaId);
  const rut = empresa.rut.replace(/[^0-9kK]/g, '').slice(0, -1);
  // Previred y la DT esperan el archivo en ANSI (Windows-1252); los caracteres que usamos caben en latin1.
  enviarArchivo(res, nombre(rut, periodo.replace('-', '')), 'text/plain; charset=windows-1252', Buffer.from(archivo.contenido, 'latin1'));
}

/** Archivo de largo fijo para cargar en Previred. */
rutasRemuneraciones.get('/periodos/:periodo/previred', (req, res) =>
  enviarDeclaracion(req, res, archivoPrevired, (rut, aaaamm) => `previred_${rut}_${aaaamm}.txt`),
);

/** Libro de Remuneraciones Electrónico para la Dirección del Trabajo. */
rutasRemuneraciones.get('/periodos/:periodo/lre', (req, res) =>
  enviarDeclaracion(req, res, archivoLre, (rut, aaaamm) => `${rut}_${aaaamm}.csv`),
);

// ─── Finiquito ───────────────────────────────────────────────────────────────

/** El trabajador desvinculado, su último contrato y la UF del mes del término. */
async function baseFiniquito(empresaId: number, valor: unknown, res: Response) {
  const id = idDeRuta(valor);
  const db = obtenerDb();
  const t = id ? await obtenerTrabajador(db, empresaId, id) : null;
  if (!t) {
    res.status(404).json({ error: 'No existe el trabajador' });
    return null;
  }
  if (t.estado !== 'desvinculado' || !t.fechaTermino) {
    res.status(409).json({ error: 'Primero desvincula al trabajador desde su ficha, con la fecha y la causal de término' });
    return null;
  }
  const c = await contratoDelPeriodo(db, t, t.fechaTermino.slice(0, 7));
  const p = await parametrosDelPeriodo(db, empresaId, t.fechaTermino.slice(0, 7));
  return { db, t, c, fechaTermino: t.fechaTermino, p };
}

/** Lo que se sabe para el finiquito: causal, última remuneración según el contrato y saldo de feriado. */
rutasRemuneraciones.get('/finiquitos/:trabajadorId', async (req, res) => {
  const base = await baseFiniquito(req.empresaId!, req.params.trabajadorId, res);
  if (!base) return;
  const { db, t, c, fechaTermino, p } = base;
  const saldo = await saldoVacaciones(db, t);
  const partes: { concepto: string; monto: number }[] = [];
  if (c) {
    partes.push({ concepto: 'Sueldo base', monto: c.sueldoBase });
    if (c.gratificacion === 'art50') {
      partes.push({ concepto: 'Gratificación mensual (art. 50)', monto: Math.min(Math.round(c.sueldoBase * 0.25), topeGratificacion(p.valores.ingresoMinimo)) });
    }
    if (c.colacion > 0) partes.push({ concepto: 'Colación', monto: c.colacion });
    if (c.movilizacion > 0) partes.push({ concepto: 'Movilización', monto: c.movilizacion });
  }
  const [documento] = await db
    .select({ id: documentos.id, subidoEn: documentos.subidoEn })
    .from(documentos)
    .where(and(eq(documentos.empresaId, t.empresaId), eq(documentos.entidad, 'trabajador'), eq(documentos.entidadId, String(t.id)), eq(documentos.categoria, `${PREFIJO_PRIVADO}finiquito`)))
    .orderBy(sql`${documentos.id} desc`)
    .limit(1);
  res.json({
    trabajador: { id: t.id, nombre: nombreCompleto(t), rut: t.rut, fechaIngreso: t.fechaIngreso, motivoTermino: t.motivoTermino },
    fechaTermino,
    causal: t.causalTermino,
    contrato: c ? { id: c.id, tipo: c.tipo, cargo: c.cargo } : null,
    remuneracion: { total: partes.reduce((s, x) => s + x.monto, 0), partes },
    diasFeriado: Math.max(0, saldo.saldo),
    uf: p.valores.uf,
    origenUf: p.origen,
    ultimoFiniquito: documento ?? null,
  });
});

rutasRemuneraciones.post('/finiquitos/:trabajadorId/calcular', async (req, res) => {
  const base = await baseFiniquito(req.empresaId!, req.params.trabajadorId, res);
  if (!base) return;
  const datos = validar(finiquitoSchema, req.body, res);
  if (!datos) return;
  res.json(calcularFiniquito({ ...datos, fechaIngreso: base.t.fechaIngreso, fechaTermino: base.fechaTermino, uf: base.p.valores.uf }));
});

/**
 * Genera el finiquito en PDF y lo guarda en los documentos del trabajador, oculto en su portal
 * hasta que se suba la versión firmada. También deja la causal en la ficha.
 */
rutasRemuneraciones.post('/finiquitos/:trabajadorId', async (req, res) => {
  const base = await baseFiniquito(req.empresaId!, req.params.trabajadorId, res);
  if (!base) return;
  const datos = validar(finiquitoSchema, req.body, res);
  if (!datos) return;
  const { db, t, c, fechaTermino, p } = base;
  const calculo = calcularFiniquito({ ...datos, fechaIngreso: t.fechaIngreso, fechaTermino, uf: p.valores.uf });
  const empresa = await obtenerEmpresa(db, t.empresaId);
  const pdf = await pdfFiniquito(empresa, t, c, fechaTermino, datos, calculo, p.valores.uf);
  const documentoId = await db.transaction(async (tx) => {
    if (t.causalTermino !== datos.causal) await tx.update(trabajadores).set({ causalTermino: datos.causal }).where(eq(trabajadores.id, t.id));
    const id = await guardarDocumento(tx, {
      empresaId: t.empresaId,
      usuarioId: req.usuarioId!,
      nombre: `finiquito-${t.rut}.pdf`,
      tipoMime: 'application/pdf',
      contenido: pdf,
      categoria: `${PREFIJO_PRIVADO}finiquito`,
      descripcion: `Finiquito (${causalTermino(datos.causal)!.articulo}), por ${calculo.total.toLocaleString('es-CL')} pesos. Modelo para firmar.`,
      entidad: 'trabajador',
      entidadId: String(t.id),
    });
    await registrarAuditoria({ empresaId: t.empresaId, usuarioId: req.usuarioId, accion: 'finiquito', entidad: 'trabajador', entidadId: t.id, detalle: { ...datos, total: calculo.total } }, tx);
    return id;
  });
  res.status(201).json({ documentoId, calculo });
});
