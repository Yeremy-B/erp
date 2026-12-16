/**
 * Modo práctica: cada alumno tiene su propia empresa ficticia con datos de ejemplo,
 * la puede reiniciar cuando quiera, y el profesor la revisa sin poder cambiarla.
 */
import { and, asc, desc, eq, inArray, like, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import {
  asientos,
  cuentas,
  documentosCompra,
  documentosVenta,
  empresas,
  productos,
  revisionesPractica,
  terceros,
  usuarioEmpresa,
  usuarios,
} from '../db/schema.ts';
import { crearAsiento } from './contabilidad.ts';
import { aplicarMovimientos, bloquearInventario, bodegaPorDefecto } from './inventario.ts';
import { documentosPorCobrar, documentosPorPagar, resumenIva } from './reportes.ts';
import { registrarAuditoria } from './auditoria.ts';
import { ErrorNegocio } from './errores.ts';
import { PLAN_BASE } from '../../shared/contabilidad.ts';
import { aMilesimas } from '../../shared/inventario.ts';
import { calcularDv, normalizarRut } from '../../shared/rut.ts';
import {
  APERTURA_PRACTICA,
  CUENTAS_EXTRA_PRACTICA,
  EMPRESA_PRACTICA,
  ESPERADO_NOVIEMBRE,
  FECHA_APERTURA_PRACTICA,
  PRODUCTOS_PRACTICA,
  TERCEROS_PRACTICA,
} from '../../shared/practica.ts';
import type { AvancePractica, EmpresaPracticaResumen, PermisosPractica, PuntoRevision } from '../../shared/tipos.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Conexion = Db | Tx;

/** RUT ficticio para las empresas de práctica: 77.900.001-x en adelante, sin repetir. */
async function rutLibre(tx: Tx): Promise<string> {
  const usados = new Set(
    (await tx.select({ rut: empresas.rut }).from(empresas).where(like(empresas.rut, '779%'))).map((e) => e.rut),
  );
  for (let n = 77_900_001; n < 77_999_999; n++) {
    const rut = `${n}-${calcularDv(String(n))}`;
    if (!usados.has(rut)) return rut;
  }
  throw new ErrorNegocio('No quedan RUT de práctica disponibles', 409);
}

/**
 * Carga los datos de ejemplo en una empresa de práctica vacía: plan de cuentas,
 * clientes, proveedores, productos, inventario inicial y asiento de apertura.
 */
export async function sembrarEmpresaPractica(tx: Tx, empresaId: number, usuarioId: number | null): Promise<void> {
  await tx.insert(cuentas).values([
    ...PLAN_BASE.map((c) => ({ empresaId, ...c })),
    ...CUENTAS_EXTRA_PRACTICA.map((c) => ({ empresaId, ...c })),
  ]);
  await tx.insert(terceros).values(TERCEROS_PRACTICA.map((t) => ({ empresaId, ...t, rut: normalizarRut(t.rut) })));
  const creados = await tx
    .insert(productos)
    .values(
      PRODUCTOS_PRACTICA.map((p) => ({
        empresaId,
        codigo: p.codigo,
        nombre: p.nombre,
        tipo: p.tipo as 'producto' | 'servicio',
        unidad: p.unidad,
        precioNeto: p.precioNeto,
      })),
    )
    .returning({ id: productos.id, codigo: productos.codigo });
  const idPorCodigo = new Map(creados.map((p) => [p.codigo, p.id]));

  await bloquearInventario(tx, empresaId);
  const bodegaId = await bodegaPorDefecto(tx, empresaId);
  await aplicarMovimientos(
    tx,
    empresaId,
    usuarioId,
    FECHA_APERTURA_PRACTICA,
    PRODUCTOS_PRACTICA.filter((p) => p.stockInicial !== null).map((p) => ({
      tipo: 'inventario_inicial' as const,
      bodegaId,
      productoId: idPorCodigo.get(p.codigo)!,
      milesimas: aMilesimas(p.stockInicial!),
      costoUnitario: p.costoInicial,
      nota: 'Inventario inicial de la empresa de práctica',
    })),
  );

  const filas = await tx.select({ id: cuentas.id, codigo: cuentas.codigo }).from(cuentas).where(eq(cuentas.empresaId, empresaId));
  const cuentaPorCodigo = new Map(filas.map((c) => [c.codigo, c.id]));
  await crearAsiento(
    tx as unknown as Db,
    { empresaId, usuarioId: usuarioId ?? undefined },
    {
      fecha: FECHA_APERTURA_PRACTICA,
      glosa: 'Asiento de apertura',
      lineas: APERTURA_PRACTICA.map((l) => ({ cuentaId: cuentaPorCodigo.get(l.codigo)!, debe: l.debe, haber: l.haber, detalle: null })),
    },
  );
}

/** Crea la empresa de práctica de un alumno, con él como administrador, y carga los datos de ejemplo. */
export async function crearEmpresaPractica(tx: Tx, alumnoId: number, creadoPor: number): Promise<number> {
  const [empresa] = await tx
    .insert(empresas)
    .values({
      rut: await rutLibre(tx),
      razonSocial: EMPRESA_PRACTICA.razonSocial,
      giro: EMPRESA_PRACTICA.giro,
      direccion: EMPRESA_PRACTICA.direccion,
      comuna: EMPRESA_PRACTICA.comuna,
      ciudad: EMPRESA_PRACTICA.ciudad,
      esPractica: true,
      practicaDe: alumnoId,
    })
    .returning({ id: empresas.id });
  await tx.insert(usuarioEmpresa).values({ usuarioId: alumnoId, empresaId: empresa!.id, rol: 'administrador' });
  await sembrarEmpresaPractica(tx, empresa!.id, alumnoId);
  await registrarAuditoria(
    { empresaId: empresa!.id, usuarioId: creadoPor, accion: 'crear_empresa_practica', entidad: 'empresa', entidadId: empresa!.id },
    tx,
  );
  return empresa!.id;
}

/**
 * Deja la empresa de práctica como recién creada: borra todo lo que el alumno registró y
 * vuelve a cargar los datos de ejemplo. Se conservan el id, el RUT, los usuarios y las
 * revisiones del profesor.
 */
export async function reiniciarEmpresaPractica(tx: Tx, empresaId: number, usuarioId: number): Promise<void> {
  const [empresa] = await tx.select().from(empresas).where(eq(empresas.id, empresaId));
  if (!empresa?.esPractica) throw new ErrorNegocio('Solo se puede reiniciar una empresa de práctica', 400);
  await tx.execute(sql`select pg_advisory_xact_lock(9001, ${empresaId})`);

  const vinculos = (await tx.select().from(usuarioEmpresa).where(eq(usuarioEmpresa.empresaId, empresaId))).filter(
    (v) => v.rol !== 'trabajador',
  );
  const revisiones = await tx.select().from(revisionesPractica).where(eq(revisionesPractica.empresaId, empresaId));

  // Las notas de crédito apuntan a su factura con una restricción; se sueltan antes de borrar.
  await tx.update(documentosVenta).set({ referenciaId: null }).where(eq(documentosVenta.empresaId, empresaId));
  await tx.update(documentosCompra).set({ referenciaId: null }).where(eq(documentosCompra.empresaId, empresaId));
  await tx.delete(empresas).where(eq(empresas.id, empresaId));

  await tx.insert(empresas).values(empresa);
  if (vinculos.length > 0) await tx.insert(usuarioEmpresa).values(vinculos);
  if (revisiones.length > 0) await tx.insert(revisionesPractica).values(revisiones);
  await sembrarEmpresaPractica(tx, empresaId, usuarioId);
  await registrarAuditoria({ empresaId, usuarioId, accion: 'reiniciar_empresa_practica', entidad: 'empresa', entidadId: empresaId }, tx);
}

/**
 * Quién administra el modo práctica y quién revisa. Administra quien es administrador
 * de una empresa que no es de práctica (la cuenta principal del sistema).
 * Revisa el profesor y también quien administra.
 */
export async function permisosPractica(db: Conexion, usuarioId: number): Promise<PermisosPractica> {
  const [usuario] = await db.select({ esProfesor: usuarios.esProfesor }).from(usuarios).where(eq(usuarios.id, usuarioId));
  const [admin] = await db
    .select({ id: empresas.id })
    .from(usuarioEmpresa)
    .innerJoin(empresas, eq(empresas.id, usuarioEmpresa.empresaId))
    .where(
      and(
        eq(usuarioEmpresa.usuarioId, usuarioId),
        eq(usuarioEmpresa.activo, true),
        eq(usuarioEmpresa.rol, 'administrador'),
        eq(empresas.esPractica, false),
      ),
    )
    .limit(1);
  const gestor = Boolean(admin);
  return { gestor, profesor: Boolean(usuario?.esProfesor), revisa: gestor || Boolean(usuario?.esProfesor) };
}

/** True si el usuario puede entrar a mirar esa empresa como profesor (sin ser miembro de ella). */
export async function puedeRevisar(db: Conexion, usuarioId: number, empresaId: number): Promise<boolean> {
  const [empresa] = await db.select({ esPractica: empresas.esPractica }).from(empresas).where(eq(empresas.id, empresaId));
  if (!empresa?.esPractica) return false;
  return (await permisosPractica(db, usuarioId)).revisa;
}

/** True si la empresa es de práctica. */
export async function esEmpresaPractica(db: Conexion, empresaId: number): Promise<boolean> {
  const [empresa] = await db.select({ esPractica: empresas.esPractica }).from(empresas).where(eq(empresas.id, empresaId));
  return Boolean(empresa?.esPractica);
}

/** Lista de empresas de práctica, con el alumno, su avance y la última revisión. */
export async function listarEmpresasPractica(db: Db): Promise<EmpresaPracticaResumen[]> {
  const lista = await db
    .select({
      id: empresas.id,
      rut: empresas.rut,
      razonSocial: empresas.razonSocial,
      creadaEn: empresas.creadaEn,
      alumnoId: usuarios.id,
      alumno: usuarios.nombre,
      email: usuarios.email,
    })
    .from(empresas)
    .leftJoin(usuarios, eq(usuarios.id, empresas.practicaDe))
    .where(eq(empresas.esPractica, true))
    .orderBy(asc(usuarios.nombre), asc(empresas.id));
  if (lista.length === 0) return [];
  const ids = lista.map((e) => e.id);

  const contar = async (tabla: typeof documentosVenta | typeof documentosCompra | typeof asientos) =>
    new Map(
      (
        await db
          .select({ empresaId: tabla.empresaId, total: sql<number>`count(*)::int` })
          .from(tabla)
          .where(inArray(tabla.empresaId, ids))
          .groupBy(tabla.empresaId)
      ).map((f) => [f.empresaId, f.total]),
    );
  const ventas = await contar(documentosVenta);
  const compras = await contar(documentosCompra);
  const asientosPorEmpresa = await contar(asientos);

  const revisiones = await db
    .select({
      empresaId: revisionesPractica.empresaId,
      nota: revisionesPractica.nota,
      comentario: revisionesPractica.comentario,
      fecha: revisionesPractica.creadaEn,
    })
    .from(revisionesPractica)
    .where(inArray(revisionesPractica.empresaId, ids))
    .orderBy(desc(revisionesPractica.creadaEn));
  const ultima = new Map<number, (typeof revisiones)[number]>();
  for (const r of revisiones) if (!ultima.has(r.empresaId)) ultima.set(r.empresaId, r);

  return lista.map((e) => ({
    id: e.id,
    rut: e.rut,
    razonSocial: e.razonSocial,
    alumnoId: e.alumnoId,
    alumno: e.alumno ?? 'Sin alumno',
    email: e.email,
    creadaEn: e.creadaEn.toISOString(),
    ventas: ventas.get(e.id) ?? 0,
    compras: compras.get(e.id) ?? 0,
    // El asiento de apertura viene con los datos de ejemplo.
    asientos: Math.max(0, (asientosPorEmpresa.get(e.id) ?? 0) - 1),
    ultimaRevision: ultima.has(e.id)
      ? { nota: ultima.get(e.id)!.nota, comentario: ultima.get(e.id)!.comentario, fecha: ultima.get(e.id)!.fecha.toISOString() }
      : null,
  }));
}

const NOMBRE_DOC: Record<string, string> = { factura: 'Factura', boleta: 'Boleta', nota_credito: 'Nota de crédito' };

/**
 * Compara lo que el alumno registró con lo que pide el caso de noviembre: documentos con
 * su total, IVA del mes, saldos por cobrar y por pagar, y stock final de cada producto.
 */
export async function revisarCaso(db: Db, empresaId: number): Promise<AvancePractica> {
  const esperado = ESPERADO_NOVIEMBRE;
  const puntos: PuntoRevision[] = [];
  const pesos = (n: number) => `$${n.toLocaleString('es-CL')}`;

  const ventas = await db
    .select({ tipo: documentosVenta.tipo, folio: documentosVenta.folio, total: documentosVenta.total, estado: documentosVenta.estado })
    .from(documentosVenta)
    .where(eq(documentosVenta.empresaId, empresaId));
  for (const e of esperado.ventas) {
    const doc = ventas.find((v) => v.tipo === e.tipo && v.folio === e.folio && v.estado !== 'anulado');
    puntos.push({
      grupo: 'Ventas',
      punto: `${NOMBRE_DOC[e.tipo]} N° ${e.folio}`,
      esperado: pesos(e.total),
      registrado: doc ? pesos(Number(doc.total)) : 'No está',
      ok: Boolean(doc && Number(doc.total) === e.total),
    });
  }

  const compras = await db
    .select({
      tipo: documentosCompra.tipo,
      folio: documentosCompra.folio,
      total: documentosCompra.total,
      estado: documentosCompra.estado,
      rut: documentosCompra.proveedorRut,
    })
    .from(documentosCompra)
    .where(eq(documentosCompra.empresaId, empresaId));
  for (const e of esperado.compras) {
    const rut = normalizarRut(e.rut);
    const doc = compras.find((c) => c.tipo === e.tipo && Number(c.folio) === e.folio && c.rut === rut && c.estado !== 'anulado');
    puntos.push({
      grupo: 'Compras',
      punto: `${NOMBRE_DOC[e.tipo]} N° ${e.folio}`,
      esperado: pesos(e.total),
      registrado: doc ? pesos(Number(doc.total)) : 'No está',
      ok: Boolean(doc && Number(doc.total) === e.total),
    });
  }

  const anio = Number(esperado.periodo.slice(0, 4));
  const iva = await resumenIva(db, empresaId, anio, esperado.periodo);
  const delMes = iva.meses.find((m) => m.periodo === esperado.periodo);
  const debito = delMes?.debito ?? 0;
  const credito = delMes?.credito ?? 0;
  puntos.push({ grupo: 'IVA de noviembre', punto: 'IVA débito fiscal', esperado: pesos(esperado.ivaDebito), registrado: pesos(debito), ok: debito === esperado.ivaDebito });
  puntos.push({ grupo: 'IVA de noviembre', punto: 'IVA crédito fiscal', esperado: pesos(esperado.ivaCredito), registrado: pesos(credito), ok: credito === esperado.ivaCredito });

  const porCobrar = (await documentosPorCobrar(db, empresaId)).reduce((s, d) => s + d.saldo, 0);
  const porPagar = (await documentosPorPagar(db, empresaId)).reduce((s, d) => s + d.saldo, 0);
  puntos.push({ grupo: 'Saldos', punto: 'Por cobrar a clientes', esperado: pesos(esperado.porCobrar), registrado: pesos(porCobrar), ok: porCobrar === esperado.porCobrar });
  puntos.push({ grupo: 'Saldos', punto: 'Por pagar a proveedores', esperado: pesos(esperado.porPagar), registrado: pesos(porPagar), ok: porPagar === esperado.porPagar });

  const stock = await db.execute<{ codigo: string; cantidad: string }>(
    sql`select p.codigo, coalesce(sum(e.cantidad), 0) as cantidad from productos p
        left join existencias e on e.producto_id = p.id
        where p.empresa_id = ${empresaId} group by p.codigo`,
  );
  const cantidades = new Map(Array.from(stock).map((f) => [f.codigo, Number(f.cantidad)]));
  for (const [codigo, cantidad] of Object.entries(esperado.stock)) {
    const tiene = cantidades.get(codigo);
    puntos.push({
      grupo: 'Stock final',
      punto: codigo,
      esperado: String(cantidad),
      registrado: tiene === undefined ? 'No está' : String(tiene),
      ok: tiene === cantidad,
    });
  }

  return { periodo: esperado.periodo, correctos: puntos.filter((p) => p.ok).length, total: puntos.length, puntos };
}
