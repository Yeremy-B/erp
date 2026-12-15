import { Router, type Response } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, desc, eq, ilike, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { contratos, documentos, trabajadores, usuarioEmpresa, usuarios, vacaciones } from '../db/schema.ts';
import { esDuplicado } from '../db/errores.ts';
import { registrarAuditoria } from '../services/auditoria.ts';
import { enviarArchivo, enviarDocumento, guardarDocumento, nombreDeArchivo, recibirArchivo, tipoDeArchivo } from '../services/documentos.ts';
import { crearXlsx, enviarXlsx, hoyEnChile } from '../services/excel.ts';
import {
  leerImportacion,
  modoImportacion,
  primerError,
  recibirExcel,
  type DefinicionImportacion,
} from '../services/importacion.ts';
import {
  obtenerEmpresa,
  obtenerTrabajador,
  pdfComprobanteVacaciones,
  pdfContrato,
  saldoVacaciones,
  type Trabajador,
} from '../services/rrhh.ts';
import { idDeRuta, validar } from '../validar.ts';
import { parsearCantidad, parsearEntero, parsearFecha, simplificar, textoDeCelda } from '../../shared/celdas.ts';
import { formatearDia } from '../../shared/formato.ts';
import { formatearRut, normalizarRut } from '../../shared/rut.ts';
import {
  accesoPortalSchema,
  afpDesdeTexto,
  ajusteVacacionesSchema,
  aniosSinFeriados,
  avisosContrato,
  CATEGORIAS_DOCUMENTO_TRABAJADOR,
  contratoSchema,
  desvinculacionSchema,
  diasHabilesVacaciones,
  NOMBRE_AFP,
  NOMBRE_SALUD,
  NOMBRE_TIPO_CUENTA_BANCO,
  nombreCompleto,
  resolucionVacacionSchema,
  trabajadorSchema,
  TIPOS_CUENTA_BANCO,
  vacacionSchema,
  type TrabajadorNuevo,
} from '../../shared/rrhh.ts';
import { z } from 'zod';

/** Recursos humanos: fichas, documentos, contratos, vacaciones y acceso al portal. Administrador y RR.HH. */
export const rutasRrhh = Router();

/** Bloqueo por empresa para importar trabajadores sin carreras. */
const BLOQUEO_RRHH = 3005;

const columnasLista = {
  id: trabajadores.id,
  rut: trabajadores.rut,
  nombres: trabajadores.nombres,
  apellidoPaterno: trabajadores.apellidoPaterno,
  apellidoMaterno: trabajadores.apellidoMaterno,
  cargo: trabajadores.cargo,
  area: trabajadores.area,
  fechaIngreso: trabajadores.fechaIngreso,
  estado: trabajadores.estado,
  fechaTermino: trabajadores.fechaTermino,
  email: trabajadores.email,
  tieneAcceso: sql<boolean>`${trabajadores.usuarioId} is not null`,
};

async function listar(empresaId: number, estado?: string, buscar?: string) {
  const filtros: (SQL | undefined)[] = [eq(trabajadores.empresaId, empresaId)];
  if (estado === 'activo' || estado === 'desvinculado') filtros.push(eq(trabajadores.estado, estado));
  if (buscar) {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rut = buscar.replace(/[^0-9kK]/g, '');
    filtros.push(
      or(
        ilike(sql`${trabajadores.nombres} || ' ' || ${trabajadores.apellidoPaterno} || ' ' || coalesce(${trabajadores.apellidoMaterno}, '')`, patron),
        ilike(trabajadores.cargo, patron),
        rut.length >= 3 ? ilike(sql`replace(${trabajadores.rut}, '-', '')`, `%${rut}%`) : undefined,
      ),
    );
  }
  return obtenerDb()
    .select(columnasLista)
    .from(trabajadores)
    .where(and(...filtros))
    .orderBy(trabajadores.apellidoPaterno, trabajadores.nombres)
    .limit(3000);
}

rutasRrhh.get('/trabajadores', async (req, res) => {
  const buscar = typeof req.query.buscar === 'string' ? req.query.buscar.trim().slice(0, 100) : undefined;
  const estado = typeof req.query.estado === 'string' ? req.query.estado : undefined;
  res.json(await listar(req.empresaId!, estado, buscar || undefined));
});

// ─── Excel ───────────────────────────────────────────────────────────────────

const COLUMNAS_EXCEL = [
  { titulo: 'RUT', ancho: 14 },
  { titulo: 'Nombres', ancho: 22 },
  { titulo: 'Apellido paterno', ancho: 18 },
  { titulo: 'Apellido materno', ancho: 18 },
  { titulo: 'Fecha de nacimiento', ancho: 14 },
  { titulo: 'Sexo', ancho: 7 },
  { titulo: 'Nacionalidad', ancho: 12 },
  { titulo: 'Estado civil', ancho: 12 },
  { titulo: 'Dirección', ancho: 28 },
  { titulo: 'Comuna', ancho: 16 },
  { titulo: 'Ciudad', ancho: 14 },
  { titulo: 'Teléfono', ancho: 14 },
  { titulo: 'Email', ancho: 26 },
  { titulo: 'Cargo', ancho: 22 },
  { titulo: 'Área', ancho: 16 },
  { titulo: 'Fecha de ingreso', ancho: 14 },
  { titulo: 'AFP', ancho: 11 },
  { titulo: 'Salud', ancho: 9 },
  { titulo: 'Isapre', ancho: 14 },
  { titulo: 'Banco', ancho: 18 },
  { titulo: 'Tipo de cuenta', ancho: 16 },
  { titulo: 'N° de cuenta', ancho: 16 },
  { titulo: 'Cargas familiares', ancho: 10 },
  { titulo: 'Plan isapre (UF)', ancho: 10 },
];

rutasRrhh.get('/trabajadores/plantilla', async (_req, res) => {
  const ejemplo = [
    [
      '12.345.678-5', 'María José', 'González', 'Pérez', '15-03-1990', 'F', 'Chilena', 'Soltera', 'Los Aromos 456', 'Ñuñoa', 'Santiago',
      '+56 9 1234 5678', 'maria@ejemplo.cl', 'Asistente contable', 'Administración', '01-12-2026', 'Habitat', 'Fonasa', '', 'Banco Estado',
      'Cuenta vista o RUT', '12345678', 1, '',
    ],
  ];
  enviarXlsx(res, 'plantilla-trabajadores.xlsx', await crearXlsx('Trabajadores', COLUMNAS_EXCEL, ejemplo));
});

rutasRrhh.get('/trabajadores/exportar', async (req, res) => {
  const filas = (
    await obtenerDb()
      .select()
      .from(trabajadores)
      .where(eq(trabajadores.empresaId, req.empresaId!))
      .orderBy(trabajadores.apellidoPaterno, trabajadores.nombres)
  ).map((t) => [
    formatearRut(t.rut),
    t.nombres,
    t.apellidoPaterno,
    t.apellidoMaterno,
    t.fechaNacimiento ? formatearDia(t.fechaNacimiento) : null,
    t.sexo,
    t.nacionalidad,
    t.estadoCivil,
    t.direccion,
    t.comuna,
    t.ciudad,
    t.telefono,
    t.email,
    t.cargo,
    t.area,
    formatearDia(t.fechaIngreso),
    t.afp ? NOMBRE_AFP[t.afp] : null,
    NOMBRE_SALUD[t.salud],
    t.isapre,
    t.banco,
    t.tipoCuentaBanco ? NOMBRE_TIPO_CUENTA_BANCO[t.tipoCuentaBanco] : null,
    t.numeroCuentaBanco,
    t.cargasFamiliares,
    t.planIsapreUf,
  ]);
  enviarXlsx(res, `trabajadores-${hoyEnChile()}.xlsx`, await crearXlsx('Trabajadores', COLUMNAS_EXCEL, filas));
});

type CampoTrabajador =
  | 'rut' | 'nombres' | 'apellidoPaterno' | 'apellidoMaterno' | 'fechaNacimiento' | 'sexo' | 'nacionalidad' | 'estadoCivil'
  | 'direccion' | 'comuna' | 'ciudad' | 'telefono' | 'email' | 'cargo' | 'area' | 'fechaIngreso' | 'afp' | 'salud' | 'isapre'
  | 'banco' | 'tipoCuentaBanco' | 'numeroCuentaBanco' | 'cargasFamiliares' | 'planIsapreUf';

function leerFechaCelda(valor: unknown): string | null | undefined {
  if (valor === null || valor === undefined || textoDeCelda(valor) === '') return null;
  return parsearFecha(valor) ?? undefined;
}

const definicionTrabajadores: DefinicionImportacion<CampoTrabajador, TrabajadorNuevo> = {
  campos: {
    rut: { titulos: ['rut', 'r.u.t.', 'rut trabajador'], obligatorio: true },
    nombres: { titulos: ['nombres', 'nombre'], obligatorio: true },
    apellidoPaterno: { titulos: ['apellido paterno', 'paterno', 'primer apellido'], obligatorio: true },
    apellidoMaterno: { titulos: ['apellido materno', 'materno', 'segundo apellido'], obligatorio: false },
    fechaNacimiento: { titulos: ['fecha de nacimiento', 'nacimiento', 'fecha nacimiento'], obligatorio: false },
    sexo: { titulos: ['sexo', 'genero'], obligatorio: false },
    nacionalidad: { titulos: ['nacionalidad'], obligatorio: false },
    estadoCivil: { titulos: ['estado civil'], obligatorio: false },
    direccion: { titulos: ['direccion', 'domicilio'], obligatorio: false },
    comuna: { titulos: ['comuna'], obligatorio: false },
    ciudad: { titulos: ['ciudad'], obligatorio: false },
    telefono: { titulos: ['telefono', 'celular', 'fono'], obligatorio: false },
    email: { titulos: ['email', 'correo', 'correo electronico', 'e-mail'], obligatorio: false },
    cargo: { titulos: ['cargo', 'puesto'], obligatorio: false },
    area: { titulos: ['area', 'departamento', 'centro de costo'], obligatorio: false },
    fechaIngreso: { titulos: ['fecha de ingreso', 'ingreso', 'fecha ingreso'], obligatorio: true },
    afp: { titulos: ['afp'], obligatorio: false },
    salud: { titulos: ['salud', 'sistema de salud', 'prevision de salud'], obligatorio: false },
    isapre: { titulos: ['isapre'], obligatorio: false },
    banco: { titulos: ['banco'], obligatorio: false },
    tipoCuentaBanco: { titulos: ['tipo de cuenta', 'tipo cuenta'], obligatorio: false },
    numeroCuentaBanco: { titulos: ['n° de cuenta', 'numero de cuenta', 'cuenta', 'nro de cuenta', 'n de cuenta'], obligatorio: false },
    cargasFamiliares: { titulos: ['cargas familiares', 'cargas'], obligatorio: false },
    planIsapreUf: { titulos: ['plan isapre (uf)', 'plan isapre', 'plan de salud (uf)', 'plan uf'], obligatorio: false },
  },
  leerFila(celda) {
    const texto = (c: CampoTrabajador) => textoDeCelda(celda(c));
    const nacimiento = leerFechaCelda(celda('fechaNacimiento'));
    if (nacimiento === undefined) return { error: 'La fecha de nacimiento no es válida (usa dd-mm-aaaa)' };
    const ingreso = leerFechaCelda(celda('fechaIngreso'));
    if (!ingreso) return { error: 'La fecha de ingreso no es válida (usa dd-mm-aaaa)' };
    const afp = afpDesdeTexto(texto('afp'));
    if (afp === undefined) return { error: `No reconozco la AFP "${texto('afp')}"` };
    const sexoTexto = simplificar(texto('sexo'));
    const sexo = sexoTexto === '' ? null : sexoTexto.startsWith('f') ? 'F' : sexoTexto.startsWith('m') ? 'M' : undefined;
    if (sexo === undefined) return { error: 'En Sexo escribe F o M' };
    const saludTexto = simplificar(texto('salud'));
    const salud = saludTexto === '' || saludTexto === 'fonasa' ? 'fonasa' : saludTexto === 'isapre' ? 'isapre' : undefined;
    if (salud === undefined) return { error: 'En Salud escribe Fonasa o Isapre' };
    const tipoTexto = simplificar(texto('tipoCuentaBanco'));
    const tipoCuentaBanco =
      tipoTexto === '' ? null : TIPOS_CUENTA_BANCO.find((t) => tipoTexto.includes(t) || (t === 'vista' && tipoTexto.includes('rut')));
    if (tipoCuentaBanco === undefined) return { error: 'En Tipo de cuenta escribe corriente, vista o ahorro' };
    const cargasFamiliares = parsearEntero(celda('cargasFamiliares'));
    if (cargasFamiliares === null) return { error: 'En Cargas familiares escribe un número entero' };
    const planIsapreUf = texto('planIsapreUf') === '' ? null : parsearCantidad(celda('planIsapreUf'));
    if (planIsapreUf === null && texto('planIsapreUf') !== '') return { error: 'El plan de isapre debe ser un número en UF (hasta 3 decimales)' };

    const r = trabajadorSchema.safeParse({
      rut: texto('rut'),
      nombres: texto('nombres'),
      apellidoPaterno: texto('apellidoPaterno'),
      apellidoMaterno: texto('apellidoMaterno'),
      fechaNacimiento: nacimiento,
      sexo,
      nacionalidad: texto('nacionalidad'),
      estadoCivil: texto('estadoCivil'),
      direccion: texto('direccion'),
      comuna: texto('comuna'),
      ciudad: texto('ciudad'),
      telefono: texto('telefono'),
      email: texto('email'),
      cargo: texto('cargo'),
      area: texto('area'),
      fechaIngreso: ingreso,
      afp,
      salud,
      isapre: texto('isapre'),
      banco: texto('banco'),
      tipoCuentaBanco,
      numeroCuentaBanco: texto('numeroCuentaBanco'),
      cargasFamiliares,
      planIsapreUf,
    });
    if (!r.success) return { error: primerError(r.error.issues) };
    return { dato: { ...r.data, rut: normalizarRut(r.data.rut) } };
  },
  clave: (d) => d.rut,
  nombreClave: 'El RUT',
};

/**
 * Importa fichas desde Excel, por RUT. A un trabajador que ya existe solo se le cambian
 * las columnas que trae el archivo.
 */
rutasRrhh.post('/trabajadores/importar', recibirExcel, async (req, res) => {
  const lectura = await leerImportacion(req.file!.buffer, definicionTrabajadores);
  if (!lectura.ok) return res.status(400).json({ error: lectura.error });
  const modo = modoImportacion(req);
  const empresaId = req.empresaId!;

  const resultado = await obtenerDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${BLOQUEO_RRHH}, ${empresaId})`);
    const existentes = new Map(
      (await tx.select().from(trabajadores).where(eq(trabajadores.empresaId, empresaId))).map((t) => [t.rut, t]),
    );
    let nuevas = 0;
    let actualizadas = 0;
    let sinCambios = 0;
    const cambios: (() => Promise<unknown>)[] = [];
    const trae = new Set(lectura.columnas as CampoTrabajador[]);

    for (const { dato } of lectura.filas) {
      const actual = existentes.get(dato.rut);
      if (!actual) {
        nuevas++;
        cambios.push(() => tx.insert(trabajadores).values({ empresaId, ...dato }));
        continue;
      }
      const nuevo: Partial<TrabajadorNuevo> = {};
      for (const [campo, valor] of Object.entries(dato) as [keyof TrabajadorNuevo, unknown][]) {
        if (campo === 'rut' || !trae.has(campo as CampoTrabajador)) continue;
        if (valor !== actual[campo as keyof Trabajador]) (nuevo as Record<string, unknown>)[campo] = valor;
      }
      if (Object.keys(nuevo).length === 0) {
        sinCambios++;
        continue;
      }
      actualizadas++;
      cambios.push(() => tx.update(trabajadores).set(nuevo).where(eq(trabajadores.id, actual.id)));
    }

    const guardar = modo === 'guardar' && lectura.errores.length === 0;
    if (guardar) {
      for (const cambio of cambios) await cambio();
      await registrarAuditoria(
        {
          empresaId,
          usuarioId: req.usuarioId,
          accion: 'importar',
          entidad: 'trabajadores',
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

// ─── Vacaciones pendientes de toda la empresa ────────────────────────────────

rutasRrhh.get('/vacaciones', async (req, res) => {
  const estado = req.query.estado === 'solicitada' || req.query.estado === 'aprobada' ? req.query.estado : undefined;
  const filas = await obtenerDb()
    .select({
      id: vacaciones.id,
      trabajadorId: vacaciones.trabajadorId,
      nombres: trabajadores.nombres,
      apellidoPaterno: trabajadores.apellidoPaterno,
      desde: vacaciones.desde,
      hasta: vacaciones.hasta,
      dias: vacaciones.dias,
      estado: vacaciones.estado,
      comentario: vacaciones.comentario,
      solicitadaEn: vacaciones.solicitadaEn,
    })
    .from(vacaciones)
    .innerJoin(trabajadores, eq(trabajadores.id, vacaciones.trabajadorId))
    .where(and(eq(vacaciones.empresaId, req.empresaId!), estado ? eq(vacaciones.estado, estado) : undefined))
    .orderBy(desc(vacaciones.desde))
    .limit(500);
  res.json(filas);
});

// ─── Ficha ───────────────────────────────────────────────────────────────────

/** Carga el trabajador de la URL o responde 404. */
async function trabajadorDeRuta(empresaId: number, valor: unknown, res: Response): Promise<Trabajador | null> {
  const id = idDeRuta(valor);
  const t = id ? await obtenerTrabajador(obtenerDb(), empresaId, id) : null;
  if (!t) res.status(404).json({ error: 'Trabajador no encontrado' });
  return t;
}

rutasRrhh.get('/trabajadores/:id', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const db = obtenerDb();
  const acceso = t.usuarioId
    ? ((
        await db
          .select({ email: usuarios.email, rol: usuarioEmpresa.rol, activo: usuarioEmpresa.activo })
          .from(usuarios)
          .leftJoin(usuarioEmpresa, and(eq(usuarioEmpresa.usuarioId, usuarios.id), eq(usuarioEmpresa.empresaId, t.empresaId)))
          .where(eq(usuarios.id, t.usuarioId))
      )[0] ?? null)
    : null;
  res.json({ ...t, acceso, vacaciones: await saldoVacaciones(db, t) });
});

rutasRrhh.post('/trabajadores', async (req, res) => {
  const datos = validar(trabajadorSchema, req.body, res);
  if (!datos) return;
  const rut = normalizarRut(datos.rut);
  try {
    const [t] = await obtenerDb()
      .insert(trabajadores)
      .values({ empresaId: req.empresaId!, ...datos, rut })
      .returning({ id: trabajadores.id });
    await registrarAuditoria({
      empresaId: req.empresaId,
      usuarioId: req.usuarioId,
      accion: 'crear',
      entidad: 'trabajador',
      entidadId: t!.id,
      detalle: { rut, nombre: nombreCompleto(datos) },
    });
    res.status(201).json(t);
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: `Ya hay un trabajador con el RUT ${formatearRut(rut)}`, campo: 'rut' });
    throw e;
  }
});

rutasRrhh.put('/trabajadores/:id', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const datos = validar(trabajadorSchema, req.body, res);
  if (!datos) return;
  const rut = normalizarRut(datos.rut);
  try {
    await obtenerDb().update(trabajadores).set({ ...datos, rut }).where(eq(trabajadores.id, t.id));
    await registrarAuditoria({
      empresaId: req.empresaId,
      usuarioId: req.usuarioId,
      accion: 'editar',
      entidad: 'trabajador',
      entidadId: t.id,
      detalle: { rut, nombre: nombreCompleto(datos) },
    });
    res.json({ id: t.id });
  } catch (e) {
    if (esDuplicado(e)) return res.status(409).json({ error: `Ya hay un trabajador con el RUT ${formatearRut(rut)}`, campo: 'rut' });
    throw e;
  }
});

/**
 * Desvincula al trabajador: guarda la fecha y el motivo, termina sus contratos vigentes y
 * suspende su acceso al portal. El finiquito se calcula en la etapa de remuneraciones.
 */
rutasRrhh.post('/trabajadores/:id/desvincular', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const datos = validar(desvinculacionSchema, req.body, res);
  if (!datos) return;
  if (t.estado === 'desvinculado') return res.status(409).json({ error: 'El trabajador ya está desvinculado' });
  if (datos.fechaTermino < t.fechaIngreso) {
    return res.status(400).json({ error: 'El término no puede ser anterior al ingreso', campo: 'fechaTermino' });
  }
  await obtenerDb().transaction(async (tx) => {
    await tx
      .update(trabajadores)
      .set({ estado: 'desvinculado', fechaTermino: datos.fechaTermino, motivoTermino: datos.motivoTermino, causalTermino: datos.causalTermino })
      .where(eq(trabajadores.id, t.id));
    await tx
      .update(contratos)
      .set({ estado: 'terminado' })
      .where(and(eq(contratos.trabajadorId, t.id), eq(contratos.estado, 'vigente')));
    if (t.usuarioId) {
      await tx
        .update(usuarioEmpresa)
        .set({ activo: false })
        .where(and(eq(usuarioEmpresa.usuarioId, t.usuarioId), eq(usuarioEmpresa.empresaId, t.empresaId), eq(usuarioEmpresa.rol, 'trabajador')));
    }
    await registrarAuditoria(
      { empresaId: req.empresaId, usuarioId: req.usuarioId, accion: 'desvincular', entidad: 'trabajador', entidadId: t.id, detalle: datos },
      tx,
    );
  });
  res.json({ id: t.id });
});

rutasRrhh.post('/trabajadores/:id/reincorporar', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  if (t.estado !== 'desvinculado') return res.status(409).json({ error: 'El trabajador está activo' });
  await obtenerDb().transaction(async (tx) => {
    await tx.update(trabajadores).set({ estado: 'activo', fechaTermino: null, motivoTermino: null, causalTermino: null }).where(eq(trabajadores.id, t.id));
    if (t.usuarioId) {
      await tx
        .update(usuarioEmpresa)
        .set({ activo: true })
        .where(and(eq(usuarioEmpresa.usuarioId, t.usuarioId), eq(usuarioEmpresa.empresaId, t.empresaId), eq(usuarioEmpresa.rol, 'trabajador')));
    }
    await registrarAuditoria(
      { empresaId: req.empresaId, usuarioId: req.usuarioId, accion: 'reincorporar', entidad: 'trabajador', entidadId: t.id },
      tx,
    );
  });
  res.json({ id: t.id });
});

// ─── Acceso al portal ────────────────────────────────────────────────────────

function generarPasswordTemporal(): string {
  return crypto.randomBytes(9).toString('base64url');
}

/**
 * Da acceso al portal del trabajador. Si el email ya es usuario, se enlaza (si ya trabaja en el
 * sistema con otro rol, lo conserva); si no, se crea con una contraseña temporal que se muestra una vez.
 */
rutasRrhh.post('/trabajadores/:id/acceso', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const datos = validar(accesoPortalSchema, req.body, res);
  if (!datos) return;
  if (t.usuarioId) return res.status(409).json({ error: 'El trabajador ya tiene acceso. Quítalo primero para cambiar el email.' });
  if (t.estado !== 'activo') return res.status(409).json({ error: 'El trabajador está desvinculado' });

  const resultado = await obtenerDb().transaction(async (tx) => {
    const [existente] = await tx.select({ id: usuarios.id }).from(usuarios).where(eq(usuarios.email, datos.email));
    let usuarioId: number;
    let passwordTemporal: string | null = null;
    if (existente) {
      usuarioId = existente.id;
      const [otro] = await tx
        .select({ id: trabajadores.id })
        .from(trabajadores)
        .where(and(eq(trabajadores.empresaId, t.empresaId), eq(trabajadores.usuarioId, usuarioId)));
      if (otro) return { error: 'Ese email ya es el acceso de otro trabajador de la empresa' } as const;
      const [vinculo] = await tx
        .select({ rol: usuarioEmpresa.rol })
        .from(usuarioEmpresa)
        .where(and(eq(usuarioEmpresa.usuarioId, usuarioId), eq(usuarioEmpresa.empresaId, t.empresaId)));
      if (!vinculo) await tx.insert(usuarioEmpresa).values({ usuarioId, empresaId: t.empresaId, rol: 'trabajador' });
    } else {
      passwordTemporal = generarPasswordTemporal();
      const [nuevo] = await tx
        .insert(usuarios)
        .values({
          nombre: `${t.nombres} ${t.apellidoPaterno}`.slice(0, 120),
          email: datos.email,
          passwordHash: await bcrypt.hash(passwordTemporal, 12),
          debeCambiarPassword: true,
        })
        .returning({ id: usuarios.id });
      if (!nuevo) throw new Error('No se pudo crear el usuario');
      usuarioId = nuevo.id;
      await tx.insert(usuarioEmpresa).values({ usuarioId, empresaId: t.empresaId, rol: 'trabajador' });
    }
    await tx.update(trabajadores).set({ usuarioId }).where(eq(trabajadores.id, t.id));
    await registrarAuditoria(
      {
        empresaId: req.empresaId,
        usuarioId: req.usuarioId,
        accion: 'dar_acceso_portal',
        entidad: 'trabajador',
        entidadId: t.id,
        detalle: { email: datos.email, usuarioNuevo: !existente },
      },
      tx,
    );
    return { usuarioId, passwordTemporal } as const;
  });
  if ('error' in resultado) return res.status(409).json({ error: resultado.error, campo: 'email' });
  res.status(201).json(resultado);
});

/** Quita el acceso al portal. Si el usuario solo entraba como trabajador, sale de la empresa. */
rutasRrhh.delete('/trabajadores/:id/acceso', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  if (!t.usuarioId) return res.status(409).json({ error: 'El trabajador no tiene acceso' });
  const usuarioId = t.usuarioId;
  await obtenerDb().transaction(async (tx) => {
    await tx.update(trabajadores).set({ usuarioId: null }).where(eq(trabajadores.id, t.id));
    await tx
      .delete(usuarioEmpresa)
      .where(and(eq(usuarioEmpresa.usuarioId, usuarioId), eq(usuarioEmpresa.empresaId, t.empresaId), eq(usuarioEmpresa.rol, 'trabajador')));
    await registrarAuditoria(
      { empresaId: req.empresaId, usuarioId: req.usuarioId, accion: 'quitar_acceso_portal', entidad: 'trabajador', entidadId: t.id },
      tx,
    );
  });
  res.status(204).end();
});

// ─── Documentos del trabajador ───────────────────────────────────────────────

const metadatosDocumento = z.object({
  categoria: z.enum(CATEGORIAS_DOCUMENTO_TRABAJADOR).default('otro'),
  descripcion: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v ? v : null)),
  visibleTrabajador: z
    .union([z.boolean(), z.enum(['true', 'false', 'si', 'no'])])
    .optional()
    .transform((v) => v === undefined || v === true || v === 'true' || v === 'si'),
});

/** En documentos.categoria se guarda la categoría; los que el trabajador no ve llevan "privado:" delante. */
export const PREFIJO_PRIVADO = 'privado:';

export function listarDocumentosTrabajador(empresaId: number, trabajadorId: number, soloVisibles: boolean) {
  return obtenerDb()
    .select({
      id: documentos.id,
      nombre: documentos.nombre,
      tipoMime: documentos.tipoMime,
      tamano: documentos.tamano,
      categoria: documentos.categoria,
      descripcion: documentos.descripcion,
      subidoEn: documentos.subidoEn,
      subidoPor: usuarios.nombre,
    })
    .from(documentos)
    .leftJoin(usuarios, eq(usuarios.id, documentos.subidoPor))
    .where(
      and(
        eq(documentos.empresaId, empresaId),
        eq(documentos.entidad, 'trabajador'),
        eq(documentos.entidadId, String(trabajadorId)),
        soloVisibles ? sql`${documentos.categoria} not like ${`${PREFIJO_PRIVADO}%`}` : undefined,
      ),
    )
    .orderBy(desc(documentos.subidoEn))
    .then((filas) =>
      filas.map((d) => ({
        ...d,
        visibleTrabajador: !d.categoria.startsWith(PREFIJO_PRIVADO),
        categoria: d.categoria.replace(PREFIJO_PRIVADO, ''),
      })),
    );
}

rutasRrhh.get('/trabajadores/:id/documentos', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  res.json(await listarDocumentosTrabajador(t.empresaId, t.id, false));
});

rutasRrhh.post('/trabajadores/:id/documentos', recibirArchivo, async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const datos = validar(metadatosDocumento, req.body ?? {}, res);
  if (!datos) return;
  const nombre = nombreDeArchivo(req.file);
  const tipoMime = tipoDeArchivo(nombre, req.file.buffer);
  if (!tipoMime) return res.status(415).json({ error: 'Tipo de archivo no permitido, o el contenido no corresponde a su extensión' });
  const id = await obtenerDb().transaction((tx) =>
    guardarDocumento(tx, {
      empresaId: t.empresaId,
      usuarioId: req.usuarioId!,
      nombre,
      tipoMime,
      contenido: req.file!.buffer,
      categoria: `${datos.visibleTrabajador ? '' : PREFIJO_PRIVADO}${datos.categoria}`,
      descripcion: datos.descripcion,
      entidad: 'trabajador',
      entidadId: String(t.id),
    }),
  );
  res.status(201).json({ id });
});

rutasRrhh.get('/trabajadores/:id/documentos/:doc', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const doc = idDeRuta(req.params.doc);
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  await enviarDocumento(obtenerDb(), res, t.empresaId, doc, { entidad: 'trabajador', entidadId: String(t.id) });
});

rutasRrhh.delete('/trabajadores/:id/documentos/:doc', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const doc = idDeRuta(req.params.doc);
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  const db = obtenerDb();
  const [firmado] = await db.select({ id: contratos.id }).from(contratos).where(eq(contratos.documentoFirmadoId, doc));
  if (firmado) return res.status(409).json({ error: 'Es el contrato firmado de un contrato. Quítalo desde el contrato.' });
  const [borrado] = await db
    .delete(documentos)
    .where(
      and(
        eq(documentos.id, doc),
        eq(documentos.empresaId, t.empresaId),
        eq(documentos.entidad, 'trabajador'),
        eq(documentos.entidadId, String(t.id)),
      ),
    )
    .returning({ nombre: documentos.nombre });
  if (!borrado) return res.status(404).json({ error: 'Documento no encontrado' });
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: 'eliminar',
    entidad: 'documento',
    entidadId: doc,
    detalle: { nombre: borrado.nombre, de: 'trabajador', id: t.id },
  });
  res.status(204).end();
});

// ─── Contratos ───────────────────────────────────────────────────────────────

rutasRrhh.get('/trabajadores/:id/contratos', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const lista = await obtenerDb()
    .select()
    .from(contratos)
    .where(and(eq(contratos.empresaId, t.empresaId), eq(contratos.trabajadorId, t.id)))
    .orderBy(desc(contratos.fechaInicio), desc(contratos.id));
  res.json(lista.map((c) => ({ ...c, avisos: avisosContrato(c) })));
});

rutasRrhh.post('/trabajadores/:id/contratos', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const datos = validar(contratoSchema, req.body, res);
  if (!datos) return;
  if (datos.fechaInicio < t.fechaIngreso) {
    return res.status(400).json({ error: 'El contrato no puede empezar antes del ingreso del trabajador', campo: 'fechaInicio' });
  }
  const [c] = await obtenerDb()
    .insert(contratos)
    .values({ empresaId: t.empresaId, trabajadorId: t.id, ...datos, creadoPor: req.usuarioId })
    .returning({ id: contratos.id });
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: 'crear',
    entidad: 'contrato',
    entidadId: c!.id,
    detalle: { trabajador: t.id, tipo: datos.tipo, desde: datos.fechaInicio },
  });
  res.status(201).json({ id: c!.id, avisos: avisosContrato(datos) });
});

async function contratoDeRuta(empresaId: number, valor: unknown, res: Response) {
  const id = idDeRuta(valor);
  const [c] = id
    ? await obtenerDb().select().from(contratos).where(and(eq(contratos.id, id), eq(contratos.empresaId, empresaId)))
    : [];
  if (!c) res.status(404).json({ error: 'Contrato no encontrado' });
  return c ?? null;
}

rutasRrhh.put('/contratos/:id', async (req, res) => {
  const c = await contratoDeRuta(req.empresaId!, req.params.id, res);
  if (!c) return;
  if (c.estado !== 'borrador') return res.status(409).json({ error: 'Solo se puede editar un contrato en borrador. Para cambiar uno vigente, haz un anexo.' });
  const datos = validar(contratoSchema, req.body, res);
  if (!datos) return;
  const t = (await obtenerTrabajador(obtenerDb(), c.empresaId, c.trabajadorId))!;
  if (datos.fechaInicio < t.fechaIngreso) {
    return res.status(400).json({ error: 'El contrato no puede empezar antes del ingreso del trabajador', campo: 'fechaInicio' });
  }
  await obtenerDb().update(contratos).set(datos).where(eq(contratos.id, c.id));
  await registrarAuditoria({ empresaId: req.empresaId, usuarioId: req.usuarioId, accion: 'editar', entidad: 'contrato', entidadId: c.id });
  res.json({ id: c.id, avisos: avisosContrato(datos) });
});

rutasRrhh.delete('/contratos/:id', async (req, res) => {
  const c = await contratoDeRuta(req.empresaId!, req.params.id, res);
  if (!c) return;
  if (c.estado !== 'borrador') return res.status(409).json({ error: 'Solo se puede eliminar un contrato en borrador' });
  await obtenerDb().delete(contratos).where(eq(contratos.id, c.id));
  await registrarAuditoria({ empresaId: req.empresaId, usuarioId: req.usuarioId, accion: 'eliminar', entidad: 'contrato', entidadId: c.id });
  res.status(204).end();
});

/** Marca el contrato como vigente (ya firmado). Un contrato vigente anterior del mismo trabajador pasa a terminado. */
rutasRrhh.post('/contratos/:id/vigente', async (req, res) => {
  const c = await contratoDeRuta(req.empresaId!, req.params.id, res);
  if (!c) return;
  if (c.estado !== 'borrador') return res.status(409).json({ error: 'El contrato no está en borrador' });
  const t = (await obtenerTrabajador(obtenerDb(), c.empresaId, c.trabajadorId))!;
  if (t.estado !== 'activo') return res.status(409).json({ error: 'El trabajador está desvinculado' });
  await obtenerDb().transaction(async (tx) => {
    await tx
      .update(contratos)
      .set({ estado: 'terminado' })
      .where(and(eq(contratos.trabajadorId, c.trabajadorId), eq(contratos.estado, 'vigente'), ne(contratos.id, c.id)));
    await tx.update(contratos).set({ estado: 'vigente' }).where(eq(contratos.id, c.id));
    if (c.cargo !== t.cargo) await tx.update(trabajadores).set({ cargo: c.cargo }).where(eq(trabajadores.id, t.id));
    await registrarAuditoria(
      { empresaId: req.empresaId, usuarioId: req.usuarioId, accion: 'vigente', entidad: 'contrato', entidadId: c.id },
      tx,
    );
  });
  res.json({ id: c.id });
});

rutasRrhh.post('/contratos/:id/terminar', async (req, res) => {
  const c = await contratoDeRuta(req.empresaId!, req.params.id, res);
  if (!c) return;
  if (c.estado !== 'vigente') return res.status(409).json({ error: 'El contrato no está vigente' });
  await obtenerDb().update(contratos).set({ estado: 'terminado' }).where(eq(contratos.id, c.id));
  await registrarAuditoria({ empresaId: req.empresaId, usuarioId: req.usuarioId, accion: 'terminar', entidad: 'contrato', entidadId: c.id });
  res.json({ id: c.id });
});

rutasRrhh.get('/contratos/:id/pdf', async (req, res) => {
  const c = await contratoDeRuta(req.empresaId!, req.params.id, res);
  if (!c) return;
  await enviarPdfContrato(res, c);
});

export async function enviarPdfContrato(res: Response, c: typeof contratos.$inferSelect) {
  const db = obtenerDb();
  const t = (await obtenerTrabajador(db, c.empresaId, c.trabajadorId))!;
  const pdf = await pdfContrato(await obtenerEmpresa(db, c.empresaId), t, c);
  enviarArchivo(res, `contrato-${t.rut}-${c.fechaInicio}.pdf`, 'application/pdf', pdf);
}

/** Sube el contrato firmado (escaneado o con firma electrónica). Queda también en los documentos del trabajador. */
rutasRrhh.post('/contratos/:id/firmado', recibirArchivo, async (req, res) => {
  const c = await contratoDeRuta(req.empresaId!, req.params.id, res);
  if (!c) return;
  if (!req.file) return res.status(400).json({ error: 'Falta el archivo' });
  const nombre = nombreDeArchivo(req.file);
  const tipoMime = tipoDeArchivo(nombre, req.file.buffer);
  if (!tipoMime) return res.status(415).json({ error: 'Tipo de archivo no permitido, o el contenido no corresponde a su extensión' });
  const id = await obtenerDb().transaction(async (tx) => {
    const docId = await guardarDocumento(tx, {
      empresaId: c.empresaId,
      usuarioId: req.usuarioId!,
      nombre,
      tipoMime,
      contenido: req.file!.buffer,
      categoria: 'contrato',
      descripcion: `Contrato firmado desde el ${formatearDia(c.fechaInicio)}`,
      entidad: 'trabajador',
      entidadId: String(c.trabajadorId),
    });
    await tx.update(contratos).set({ documentoFirmadoId: docId }).where(eq(contratos.id, c.id));
    if (c.documentoFirmadoId) await tx.delete(documentos).where(eq(documentos.id, c.documentoFirmadoId));
    return docId;
  });
  res.status(201).json({ id });
});

rutasRrhh.get('/contratos/:id/firmado', async (req, res) => {
  const c = await contratoDeRuta(req.empresaId!, req.params.id, res);
  if (!c) return;
  if (!c.documentoFirmadoId) return res.status(404).json({ error: 'El contrato no tiene versión firmada' });
  await enviarDocumento(obtenerDb(), res, c.empresaId, c.documentoFirmadoId, { entidad: 'trabajador', entidadId: String(c.trabajadorId) });
});

// ─── Vacaciones ──────────────────────────────────────────────────────────────

rutasRrhh.get('/trabajadores/:id/vacaciones', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const db = obtenerDb();
  const lista = await db
    .select()
    .from(vacaciones)
    .where(and(eq(vacaciones.empresaId, t.empresaId), eq(vacaciones.trabajadorId, t.id)))
    .orderBy(desc(vacaciones.desde));
  res.json({ saldo: await saldoVacaciones(db, t), lista });
});

export async function seCruzaConOtras(trabajadorId: number, desde: string, hasta: string, sinId?: number) {
  const [cruce] = await obtenerDb()
    .select({ id: vacaciones.id })
    .from(vacaciones)
    .where(
      and(
        eq(vacaciones.trabajadorId, trabajadorId),
        inArray(vacaciones.estado, ['solicitada', 'aprobada']),
        sql`${vacaciones.desde} <= ${hasta} and ${vacaciones.hasta} >= ${desde}`,
        sinId ? ne(vacaciones.id, sinId) : undefined,
      ),
    )
    .limit(1);
  return Boolean(cruce);
}

/** Avisos al calcular días: años sin feriados cargados. */
export function avisosVacacion(desde: string, hasta: string): string[] {
  const faltan = aniosSinFeriados(desde, hasta);
  return faltan.length
    ? [`No tengo los feriados de ${faltan.join(', ')}: solo descontaré sábados y domingos. Revisa los días.`]
    : [];
}

/** RR.HH. registra vacaciones de un trabajador; con aprobar: true quedan aprobadas de inmediato. */
rutasRrhh.post('/trabajadores/:id/vacaciones', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const datos = validar(vacacionSchema.and(z.object({ aprobar: z.boolean().default(false) })), req.body, res);
  if (!datos) return;
  if (t.estado !== 'activo') return res.status(409).json({ error: 'El trabajador está desvinculado' });
  if (datos.desde < t.fechaIngreso) return res.status(400).json({ error: 'Las vacaciones no pueden ser antes del ingreso', campo: 'desde' });
  if (await seCruzaConOtras(t.id, datos.desde, datos.hasta)) {
    return res.status(409).json({ error: 'Se cruza con otras vacaciones pedidas o aprobadas', campo: 'desde' });
  }
  const dias = diasHabilesVacaciones(datos.desde, datos.hasta);
  const [v] = await obtenerDb()
    .insert(vacaciones)
    .values({
      empresaId: t.empresaId,
      trabajadorId: t.id,
      desde: datos.desde,
      hasta: datos.hasta,
      dias,
      comentario: datos.comentario,
      estado: datos.aprobar ? 'aprobada' : 'solicitada',
      solicitadaPor: req.usuarioId,
      resueltaPor: datos.aprobar ? req.usuarioId : null,
      resueltaEn: datos.aprobar ? new Date() : null,
    })
    .returning({ id: vacaciones.id });
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: datos.aprobar ? 'registrar_aprobada' : 'solicitar',
    entidad: 'vacacion',
    entidadId: v!.id,
    detalle: { trabajador: t.id, desde: datos.desde, hasta: datos.hasta, dias },
  });
  const saldo = await saldoVacaciones(obtenerDb(), t);
  const avisos = avisosVacacion(datos.desde, datos.hasta);
  if (saldo.saldo < 0) avisos.push(`El saldo queda en ${String(saldo.saldo).replace('.', ',')} días (adelanta vacaciones).`);
  res.status(201).json({ id: v!.id, dias, avisos });
});

async function vacacionDeRuta(empresaId: number, valor: unknown, res: Response) {
  const id = idDeRuta(valor);
  const [v] = id
    ? await obtenerDb().select().from(vacaciones).where(and(eq(vacaciones.id, id), eq(vacaciones.empresaId, empresaId)))
    : [];
  if (!v) res.status(404).json({ error: 'Vacaciones no encontradas' });
  return v ?? null;
}

rutasRrhh.post('/vacaciones/:id/resolver', async (req, res) => {
  const v = await vacacionDeRuta(req.empresaId!, req.params.id, res);
  if (!v) return;
  const datos = validar(resolucionVacacionSchema, req.body, res);
  if (!datos) return;
  if (v.estado !== 'solicitada') return res.status(409).json({ error: 'Esas vacaciones ya están resueltas' });
  if (!datos.aprobar && !datos.motivo) return res.status(400).json({ error: 'Indica el motivo del rechazo', campo: 'motivo' });
  const estado = datos.aprobar ? 'aprobada' : 'rechazada';
  await obtenerDb()
    .update(vacaciones)
    .set({ estado, motivoResolucion: datos.motivo, resueltaPor: req.usuarioId, resueltaEn: new Date() })
    .where(and(eq(vacaciones.id, v.id), eq(vacaciones.estado, 'solicitada')));
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: datos.aprobar ? 'aprobar' : 'rechazar',
    entidad: 'vacacion',
    entidadId: v.id,
    detalle: { motivo: datos.motivo },
  });
  res.json({ id: v.id, estado });
});

/** Anula vacaciones pedidas o aprobadas (por ejemplo, si al final no las tomó). Devuelve los días al saldo. */
rutasRrhh.post('/vacaciones/:id/anular', async (req, res) => {
  const v = await vacacionDeRuta(req.empresaId!, req.params.id, res);
  if (!v) return;
  if (v.estado !== 'solicitada' && v.estado !== 'aprobada') return res.status(409).json({ error: 'Esas vacaciones ya están rechazadas o anuladas' });
  await obtenerDb().update(vacaciones).set({ estado: 'anulada', resueltaPor: req.usuarioId, resueltaEn: new Date() }).where(eq(vacaciones.id, v.id));
  await registrarAuditoria({ empresaId: req.empresaId, usuarioId: req.usuarioId, accion: 'anular', entidad: 'vacacion', entidadId: v.id });
  res.json({ id: v.id, estado: 'anulada' });
});

rutasRrhh.get('/vacaciones/:id/comprobante', async (req, res) => {
  const v = await vacacionDeRuta(req.empresaId!, req.params.id, res);
  if (!v) return;
  await enviarComprobante(res, v);
});

export async function enviarComprobante(res: Response, v: typeof vacaciones.$inferSelect) {
  if (v.estado !== 'aprobada') return res.status(409).json({ error: 'Solo hay comprobante de vacaciones aprobadas' });
  const db = obtenerDb();
  const t = (await obtenerTrabajador(db, v.empresaId, v.trabajadorId))!;
  const pdf = await pdfComprobanteVacaciones(await obtenerEmpresa(db, v.empresaId), t, v, await saldoVacaciones(db, t));
  enviarArchivo(res, `vacaciones-${t.rut}-${v.desde}.pdf`, 'application/pdf', pdf);
}

/** Días que se suman o restan al saldo: lo que traía al empezar a usar el sistema, feriado progresivo, etc. */
rutasRrhh.put('/trabajadores/:id/vacaciones-ajuste', async (req, res) => {
  const t = await trabajadorDeRuta(req.empresaId!, req.params.id, res);
  if (!t) return;
  const datos = validar(ajusteVacacionesSchema, req.body, res);
  if (!datos) return;
  await obtenerDb()
    .update(trabajadores)
    .set({ vacacionesAjuste: datos.dias, vacacionesAjusteNota: datos.nota })
    .where(eq(trabajadores.id, t.id));
  await registrarAuditoria({
    empresaId: req.empresaId,
    usuarioId: req.usuarioId,
    accion: 'ajustar_vacaciones',
    entidad: 'trabajador',
    entidadId: t.id,
    detalle: { antes: t.vacacionesAjuste, ahora: datos.dias, nota: datos.nota },
  });
  res.json({ saldo: await saldoVacaciones(obtenerDb(), { ...t, vacacionesAjuste: datos.dias }) });
});

