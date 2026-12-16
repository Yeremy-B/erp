import { Router, type Request, type Response } from 'express';
import { and, asc, desc, eq, gt, gte, ilike, lte, ne, or, type SQL } from 'drizzle-orm';
import { obtenerDb } from '../db/index.ts';
import { documentosCompra, empresas, terceros } from '../db/schema.ts';
import { recibirArchivo } from '../services/documentos.ts';
import { ErrorXml, leerXmlCompra } from '../services/xmlCompra.ts';
import { crearXlsx, enviarXlsx, hoyEnChile } from '../services/excel.ts';
import { ErrorNegocio } from '../services/errores.ts';
import {
  anularDocumentoCompra,
  eliminarPagoCompra,
  obtenerDocumentoCompra,
  registrarDocumentoCompra,
  registrarPagoCompra,
  saldoCompra,
} from '../services/compras.ts';
import { idDeRuta, validar } from '../validar.ts';
import { formatearRut } from '../../shared/rut.ts';
import { esFechaIso, formatearDia } from '../../shared/formato.ts';
import {
  NOMBRE_DOCUMENTO_COMPRA,
  TIPOS_DOCUMENTO_COMPRA,
  anularCompraSchema,
  documentoCompraSchema,
  pagoCompraSchema,
  type TipoDocumentoCompra,
} from '../../shared/compras.ts';

/**
 * Compras de la empresa activa. Todos los roles las ven; registran, anulan y pagan
 * administración y contabilidad.
 */
export const rutasCompras = Router();

const columnasLista = {
  id: documentosCompra.id,
  tipo: documentosCompra.tipo,
  folio: documentosCompra.folio,
  estado: documentosCompra.estado,
  fecha: documentosCompra.fecha,
  fechaVencimiento: documentosCompra.fechaVencimiento,
  terceroId: documentosCompra.terceroId,
  proveedorRut: documentosCompra.proveedorRut,
  proveedorRazonSocial: documentosCompra.proveedorRazonSocial,
  neto: documentosCompra.neto,
  exento: documentosCompra.exento,
  iva: documentosCompra.iva,
  total: documentosCompra.total,
  referenciaId: documentosCompra.referenciaId,
  saldo: saldoCompra,
};

function texto(valor: unknown): string | undefined {
  return typeof valor === 'string' && valor.trim() ? valor.trim().slice(0, 100) : undefined;
}

function filtrosDeConsulta(empresaId: number, q: Record<string, unknown>): SQL[] | string {
  const filtros: SQL[] = [eq(documentosCompra.empresaId, empresaId)];
  const tipo = texto(q.tipo);
  if (tipo) {
    if (!TIPOS_DOCUMENTO_COMPRA.includes(tipo as TipoDocumentoCompra)) return 'Tipo de documento no válido';
    filtros.push(eq(documentosCompra.tipo, tipo as TipoDocumentoCompra));
  }
  const desde = texto(q.desde);
  const hasta = texto(q.hasta);
  if (desde) {
    if (!esFechaIso(desde)) return 'La fecha desde no es válida';
    filtros.push(gte(documentosCompra.fecha, desde));
  }
  if (hasta) {
    if (!esFechaIso(hasta)) return 'La fecha hasta no es válida';
    filtros.push(lte(documentosCompra.fecha, hasta));
  }
  const terceroId = idDeRuta(q.terceroId);
  if (terceroId) filtros.push(eq(documentosCompra.terceroId, terceroId));
  if (q.pendientes === '1') filtros.push(ne(saldoCompra, 0));
  const buscar = texto(q.buscar);
  if (buscar) {
    const patron = `%${buscar.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const condiciones = [ilike(documentosCompra.proveedorRazonSocial, patron), ilike(documentosCompra.proveedorRut, patron)];
    if (/^\d{1,10}$/.test(buscar)) condiciones.push(eq(documentosCompra.folio, Number(buscar)));
    filtros.push(or(...condiciones)!);
  }
  return filtros;
}

const puedeRegistrar = (req: Request) => req.rol === 'administrador' || req.rol === 'contabilidad';

function responderError(e: unknown, res: Response) {
  if (e instanceof ErrorNegocio) return res.status(e.estado).json({ error: e.message, campo: e.campo });
  throw e;
}

rutasCompras.get('/', async (req, res) => {
  const filtros = filtrosDeConsulta(req.empresaId!, req.query);
  if (typeof filtros === 'string') return res.status(400).json({ error: filtros });
  const lista = await obtenerDb()
    .select(columnasLista)
    .from(documentosCompra)
    .where(and(...filtros))
    .orderBy(desc(documentosCompra.fecha), desc(documentosCompra.id))
    .limit(1000);
  res.json(lista);
});

/**
 * Libro de compras a Excel. Las notas de crédito van en negativo y los anulados no suman,
 * para que el total de cada columna sea la compra real del período.
 */
rutasCompras.get('/exportar', async (req, res) => {
  const filtros = filtrosDeConsulta(req.empresaId!, req.query);
  if (typeof filtros === 'string') return res.status(400).json({ error: filtros });
  const lista = await obtenerDb()
    .select(columnasLista)
    .from(documentosCompra)
    .where(and(...filtros))
    .orderBy(documentosCompra.fecha, documentosCompra.proveedorRazonSocial, documentosCompra.folio)
    .limit(20000);
  const columnas = [
    { titulo: 'Fecha', ancho: 12 },
    { titulo: 'Documento', ancho: 24 },
    { titulo: 'Folio', ancho: 10 },
    { titulo: 'RUT', ancho: 14 },
    { titulo: 'Proveedor', ancho: 36 },
    { titulo: 'Neto', ancho: 14, formato: '#,##0' },
    { titulo: 'Exento', ancho: 14, formato: '#,##0' },
    { titulo: 'IVA', ancho: 14, formato: '#,##0' },
    { titulo: 'Total', ancho: 14, formato: '#,##0' },
    { titulo: 'Vence', ancho: 12 },
    { titulo: 'Saldo por pagar', ancho: 16, formato: '#,##0' },
    { titulo: 'Estado', ancho: 10 },
  ];
  const filas = lista.map((d) => {
    const signo = d.estado === 'anulado' ? 0 : d.tipo === 'nota_credito' ? -1 : 1;
    return [
      formatearDia(d.fecha),
      NOMBRE_DOCUMENTO_COMPRA[d.tipo],
      d.folio,
      formatearRut(d.proveedorRut),
      d.proveedorRazonSocial,
      signo * d.neto,
      signo * d.exento,
      signo * d.iva,
      signo * d.total,
      d.fechaVencimiento ? formatearDia(d.fechaVencimiento) : '',
      d.saldo,
      d.estado === 'anulado' ? 'Anulado' : 'Registrado',
    ];
  });
  enviarXlsx(res, `compras-${hoyEnChile()}.xlsx`, await crearXlsx('Compras', columnas, filas));
});

/** Facturas con saldo por pagar, de la más antigua a la más nueva por vencimiento. */
async function porPagar(empresaId: number) {
  return obtenerDb()
    .select(columnasLista)
    .from(documentosCompra)
    .where(and(eq(documentosCompra.empresaId, empresaId), eq(documentosCompra.tipo, 'factura'), eq(documentosCompra.estado, 'registrado'), gt(saldoCompra, 0)))
    .orderBy(asc(documentosCompra.fechaVencimiento), asc(documentosCompra.fecha), asc(documentosCompra.id))
    .limit(5000);
}

rutasCompras.get('/por-pagar', async (req, res) => {
  res.json({ hoy: hoyEnChile(), documentos: await porPagar(req.empresaId!) });
});

rutasCompras.get('/por-pagar/exportar', async (req, res) => {
  const hoy = hoyEnChile();
  const lista = await porPagar(req.empresaId!);
  const columnas = [
    { titulo: 'RUT', ancho: 14 },
    { titulo: 'Proveedor', ancho: 36 },
    { titulo: 'Folio', ancho: 10 },
    { titulo: 'Fecha', ancho: 12 },
    { titulo: 'Vence', ancho: 12 },
    { titulo: 'Días vencida', ancho: 12, formato: '0' },
    { titulo: 'Total', ancho: 14, formato: '#,##0' },
    { titulo: 'Saldo', ancho: 14, formato: '#,##0' },
  ];
  const filas = lista.map((d) => {
    const dias = d.fechaVencimiento && d.fechaVencimiento < hoy ? Math.round((Date.parse(hoy) - Date.parse(d.fechaVencimiento)) / 86_400_000) : 0;
    return [
      formatearRut(d.proveedorRut),
      d.proveedorRazonSocial,
      d.folio,
      formatearDia(d.fecha),
      d.fechaVencimiento ? formatearDia(d.fechaVencimiento) : '',
      dias,
      d.total,
      d.saldo,
    ];
  });
  enviarXlsx(res, `por-pagar-${hoy}.xlsx`, await crearXlsx('Por pagar', columnas, filas));
});

rutasCompras.get('/:id', async (req, res) => {
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const doc = await obtenerDocumentoCompra(obtenerDb(), req.empresaId!, id);
  if (!doc) return res.status(404).json({ error: 'Documento no encontrado' });
  res.json(doc);
});

/**
 * Lee el XML de una factura electrónica del proveedor y devuelve los datos para llenar el
 * formulario. No registra nada.
 */
rutasCompras.post('/leer-xml', recibirArchivo, async (req, res) => {
  if (!puedeRegistrar(req)) return res.status(403).json({ error: 'Tu rol no puede registrar compras' });
  if (!req.file) return res.status(400).json({ error: 'Elige el archivo XML' });
  let leida;
  try {
    leida = leerXmlCompra(req.file.buffer);
  } catch (e) {
    if (e instanceof ErrorXml) return res.status(422).json({ error: e.message });
    throw e;
  }
  const db = obtenerDb();
  const [empresa] = await db.select({ rut: empresas.rut }).from(empresas).where(eq(empresas.id, req.empresaId!));
  const [proveedor] = await db
    .select({ id: terceros.id, rut: terceros.rut, razonSocial: terceros.razonSocial, plazoPagoDias: terceros.plazoPagoDias, activo: terceros.activo, esProveedor: terceros.esProveedor })
    .from(terceros)
    .where(and(eq(terceros.empresaId, req.empresaId!), eq(terceros.rut, leida.emisor.rut)));
  const [duplicado] = proveedor
    ? await db
        .select({ id: documentosCompra.id })
        .from(documentosCompra)
        .where(
          and(
            eq(documentosCompra.empresaId, req.empresaId!),
            eq(documentosCompra.terceroId, proveedor.id),
            eq(documentosCompra.tipo, 'factura'),
            eq(documentosCompra.folio, leida.folio),
            ne(documentosCompra.estado, 'anulado'),
          ),
        )
    : [];
  const avisos = [...leida.avisos];
  if (leida.receptorRut && empresa && leida.receptorRut !== empresa.rut) {
    avisos.unshift(`La factura está emitida a otro RUT (${formatearRut(leida.receptorRut)}), no a esta empresa.`);
  }
  res.json({ ...leida, avisos, proveedor: proveedor ?? null, duplicadoId: duplicado?.id ?? null });
});

rutasCompras.post('/', async (req, res) => {
  if (!puedeRegistrar(req)) return res.status(403).json({ error: 'Tu rol no puede registrar compras' });
  const datos = validar(documentoCompraSchema, req.body, res);
  if (!datos) return;
  try {
    const id = await obtenerDb().transaction((tx) => registrarDocumentoCompra(tx, req.empresaId!, req.usuarioId!, datos));
    res.status(201).json(await obtenerDocumentoCompra(obtenerDb(), req.empresaId!, id));
  } catch (e) {
    responderError(e, res);
  }
});

rutasCompras.post('/:id/anular', async (req, res) => {
  if (!puedeRegistrar(req)) return res.status(403).json({ error: 'Tu rol no puede anular compras' });
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const datos = validar(anularCompraSchema, req.body ?? {}, res);
  if (!datos) return;
  try {
    await obtenerDb().transaction((tx) => anularDocumentoCompra(tx, req.empresaId!, req.usuarioId!, id, datos.motivo));
    res.json(await obtenerDocumentoCompra(obtenerDb(), req.empresaId!, id));
  } catch (e) {
    responderError(e, res);
  }
});

rutasCompras.post('/:id/pagos', async (req, res) => {
  if (!puedeRegistrar(req)) return res.status(403).json({ error: 'Tu rol no puede registrar pagos' });
  const id = idDeRuta(req.params.id);
  if (!id) return res.status(400).json({ error: 'Documento no válido' });
  const datos = validar(pagoCompraSchema, req.body, res);
  if (!datos) return;
  try {
    await obtenerDb().transaction((tx) => registrarPagoCompra(tx, req.empresaId!, req.usuarioId!, id, datos));
    res.status(201).json(await obtenerDocumentoCompra(obtenerDb(), req.empresaId!, id));
  } catch (e) {
    responderError(e, res);
  }
});

rutasCompras.delete('/:id/pagos/:pagoId', async (req, res) => {
  if (!puedeRegistrar(req)) return res.status(403).json({ error: 'Tu rol no puede eliminar pagos' });
  const id = idDeRuta(req.params.id);
  const pagoId = idDeRuta(req.params.pagoId);
  if (!id || !pagoId) return res.status(400).json({ error: 'Pago no válido' });
  try {
    await obtenerDb().transaction((tx) => eliminarPagoCompra(tx, req.empresaId!, req.usuarioId!, id, pagoId));
    res.json(await obtenerDocumentoCompra(obtenerDb(), req.empresaId!, id));
  } catch (e) {
    responderError(e, res);
  }
});
