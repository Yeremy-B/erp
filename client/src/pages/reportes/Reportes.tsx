import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { Aviso, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { formatearDia, formatearPesos, hoyIso } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { limitesPeriodo, nombrePeriodo } from '../../../../shared/contabilidad.ts';
import { NOMBRE_DOCUMENTO_VENTA } from '../../../../shared/ventas.ts';
import { NOMBRE_DOCUMENTO_COMPRA } from '../../../../shared/compras.ts';
import {
  NOMBRE_TRAMO,
  TRAMOS_ANTIGUEDAD,
  diasDeAtraso,
  type BalanceGeneral as Balance,
  type DocumentoConSaldo,
  type EstadoResultados,
  type FilaAntiguedad,
  type GrupoCuentas,
  type MesIva,
} from '../../../../shared/reportes.ts';

const PESTANAS = [
  ['ventas', 'Libro de ventas', false],
  ['compras', 'Libro de compras', false],
  ['iva', 'IVA mensual', true],
  ['cobrar', 'Por cobrar', false],
  ['pagar', 'Por pagar', false],
  ['resultados', 'Estado de resultados', true],
  ['balance', 'Balance general', true],
] as const;
type Pestana = (typeof PESTANAS)[number][0];

/** Reportes de gestión. Los contables (IVA, resultados y balance) son de administración y contabilidad. */
export function Reportes({ contable }: { contable: boolean }) {
  const [parametros, setParametros] = useSearchParams();
  const visibles = PESTANAS.filter(([, , soloContable]) => contable || !soloContable);
  const ver = parametros.get('ver');
  const pestana: Pestana = visibles.some(([clave]) => clave === ver) ? (ver as Pestana) : 'ventas';

  return (
    <div className="max-w-6xl space-y-6">
      <Titulo descripcion="Libros de compra y venta, IVA del mes, saldos por cobrar y por pagar, estado de resultados y balance general. Todo se descarga en Excel.">
        Reportes
      </Titulo>
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {visibles.map(([clave, nombre]) => (
          <button
            key={clave}
            className={`-mb-px border-b-2 px-4 py-2 text-sm whitespace-nowrap ${pestana === clave ? 'border-sky-700 font-medium text-sky-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
            onClick={() => setParametros(clave === 'ventas' ? {} : { ver: clave })}
          >
            {nombre}
          </button>
        ))}
      </div>
      {pestana === 'ventas' && <Libro que="ventas" />}
      {pestana === 'compras' && <Libro que="compras" />}
      {pestana === 'iva' && <Iva />}
      {pestana === 'cobrar' && <Antiguedad que="cobrar" />}
      {pestana === 'pagar' && <Antiguedad que="pagar" />}
      {pestana === 'resultados' && <Resultados />}
      {pestana === 'balance' && <BalanceGeneral />}
    </div>
  );
}

// ─── Piezas comunes ──────────────────────────────────────────────────────────

/** Carga un reporte cada vez que cambia la ruta, con su error. */
function useReporte<T>(ruta: string) {
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vigente = true;
    setDatos(null);
    setError(null);
    api
      .get<T>(ruta)
      .then((d) => vigente && setDatos(d))
      .catch((err) => vigente && setError(mensajeDeError(err)));
    return () => {
      vigente = false;
    };
  }, [ruta]);
  return { datos, error };
}

function Filtros({ children, exportar }: { children?: ReactNode; exportar: string }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      {children}
      <a className="boton-secundario ml-auto" href={`/api/reportes/${exportar}`} download>
        Descargar Excel
      </a>
    </div>
  );
}

function CampoFecha({ etiqueta, tipo = 'date', valor, cambiar }: { etiqueta: string; tipo?: 'date' | 'month'; valor: string; cambiar: (v: string) => void }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm text-slate-600">{etiqueta}</span>
      <input className="campo w-44" type={tipo} value={valor} onChange={(e) => e.target.value && cambiar(e.target.value)} />
    </label>
  );
}

const celda = 'px-4 py-2';
const celdaMonto = 'px-4 py-2 text-right whitespace-nowrap tabular-nums';

function Monto({ valor, fuerte }: { valor: number; fuerte?: boolean }) {
  return <span className={`${valor < 0 ? 'text-red-700' : ''} ${fuerte ? 'font-semibold' : ''}`}>{formatearPesos(valor)}</span>;
}

function Tabla({ cabecera, children, pie }: { cabecera: ReactNode; children: ReactNode; pie?: ReactNode }) {
  return (
    <div className="tarjeta overflow-x-auto p-0">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
          <tr>{cabecera}</tr>
        </thead>
        <tbody>{children}</tbody>
        {pie && <tfoot className="border-t border-slate-200 bg-slate-50 font-medium">{pie}</tfoot>}
      </table>
    </div>
  );
}

function Th({ children, derecha }: { children: ReactNode; derecha?: boolean }) {
  return <th className={`px-4 py-2 font-medium whitespace-nowrap ${derecha ? 'text-right' : ''}`}>{children}</th>;
}

// ─── Libros de compra y venta ────────────────────────────────────────────────

interface FilaLibro {
  id: number;
  tipo: string;
  folio: number;
  fecha: string;
  rut: string;
  razonSocial: string;
  exento: number;
  neto: number;
  iva: number;
  total: number;
}
interface Libro {
  periodo: string;
  documentos: FilaLibro[];
  resumen: (Omit<FilaLibro, 'id' | 'folio' | 'fecha' | 'rut' | 'razonSocial'> & { cantidad: number })[];
  totales: { cantidad: number; exento: number; neto: number; iva: number; total: number };
}

function Libro({ que }: { que: 'ventas' | 'compras' }) {
  const [periodo, setPeriodo] = useState(hoyIso().slice(0, 7));
  const { datos, error } = useReporte<Libro>(`/reportes/libro-${que}?periodo=${periodo}`);
  const nombres: Record<string, string> = que === 'ventas' ? NOMBRE_DOCUMENTO_VENTA : NOMBRE_DOCUMENTO_COMPRA;
  const ruta = que === 'ventas' ? '/ventas' : '/compras';

  return (
    <div className="space-y-4">
      <Filtros exportar={`libro-${que}/exportar?periodo=${periodo}`}>
        <CampoFecha etiqueta="Mes" tipo="month" valor={periodo} cambiar={setPeriodo} />
      </Filtros>
      {error && <Aviso>{error}</Aviso>}
      {!datos ? (
        !error && <Cargando />
      ) : datos.documentos.length === 0 ? (
        <p className="text-sm text-slate-500">
          No hay documentos {que === 'ventas' ? 'emitidos' : 'registrados'} en {nombrePeriodo(periodo).toLowerCase()}.
        </p>
      ) : (
        <>
          <Tabla
            cabecera={
              <>
                <Th>Resumen de {nombrePeriodo(periodo).toLowerCase()}</Th>
                <Th derecha>Documentos</Th>
                <Th derecha>Exento</Th>
                <Th derecha>Neto</Th>
                <Th derecha>IVA</Th>
                <Th derecha>Total</Th>
              </>
            }
            pie={
              <tr>
                <td className={celda}>Total</td>
                <td className={celdaMonto}>{datos.totales.cantidad}</td>
                <td className={celdaMonto}>
                  <Monto valor={datos.totales.exento} />
                </td>
                <td className={celdaMonto}>
                  <Monto valor={datos.totales.neto} />
                </td>
                <td className={celdaMonto}>
                  <Monto valor={datos.totales.iva} />
                </td>
                <td className={celdaMonto}>
                  <Monto valor={datos.totales.total} />
                </td>
              </tr>
            }
          >
            {datos.resumen.map((r) => (
              <tr key={r.tipo} className="border-b border-slate-100 last:border-0">
                <td className={celda}>{nombres[r.tipo] ?? r.tipo}</td>
                <td className={celdaMonto}>{r.cantidad}</td>
                <td className={celdaMonto}>
                  <Monto valor={r.exento} />
                </td>
                <td className={celdaMonto}>
                  <Monto valor={r.neto} />
                </td>
                <td className={celdaMonto}>
                  <Monto valor={r.iva} />
                </td>
                <td className={celdaMonto}>
                  <Monto valor={r.total} />
                </td>
              </tr>
            ))}
          </Tabla>
          <Tabla
            cabecera={
              <>
                <Th>Documento</Th>
                <Th>Fecha</Th>
                <Th>{que === 'ventas' ? 'Cliente' : 'Proveedor'}</Th>
                <Th derecha>Exento</Th>
                <Th derecha>Neto</Th>
                <Th derecha>IVA</Th>
                <Th derecha>Total</Th>
              </>
            }
          >
            {datos.documentos.map((d) => (
              <tr key={d.id} className="border-b border-slate-100 last:border-0">
                <td className={`${celda} whitespace-nowrap`}>
                  <Link className="text-sky-700 hover:underline" to={`${ruta}/${d.id}`}>
                    {nombres[d.tipo] ?? d.tipo} N° {d.folio}
                  </Link>
                </td>
                <td className={`${celda} whitespace-nowrap`}>{formatearDia(d.fecha)}</td>
                <td className={celda}>
                  {d.razonSocial || 'Sin cliente'}
                  {d.rut && <span className="block text-xs text-slate-500">{formatearRut(d.rut)}</span>}
                </td>
                <td className={celdaMonto}>
                  <Monto valor={d.exento} />
                </td>
                <td className={celdaMonto}>
                  <Monto valor={d.neto} />
                </td>
                <td className={celdaMonto}>
                  <Monto valor={d.iva} />
                </td>
                <td className={celdaMonto}>
                  <Monto valor={d.total} />
                </td>
              </tr>
            ))}
          </Tabla>
          <p className="text-xs text-slate-500">
            Las notas de crédito restan. {que === 'ventas' && 'Son documentos internos: el libro oficial ante el SII llega con la facturación electrónica.'}
          </p>
        </>
      )}
    </div>
  );
}

// ─── IVA ─────────────────────────────────────────────────────────────────────

function Iva() {
  const anioActual = Number(hoyIso().slice(0, 4));
  const [anio, setAnio] = useState(anioActual);
  const { datos, error } = useReporte<{ anio: number; remanenteInicial: number; meses: MesIva[] }>(`/reportes/iva?anio=${anio}`);
  const suma = (f: (m: MesIva) => number) => (datos?.meses ?? []).reduce((s, m) => s + f(m), 0);

  return (
    <div className="space-y-4">
      <Filtros exportar={`iva/exportar?anio=${anio}`}>
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Año</span>
          <select className="campo w-32" value={anio} onChange={(e) => setAnio(Number(e.target.value))}>
            {Array.from({ length: 6 }, (_, i) => anioActual - i).map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
      </Filtros>
      {error && <Aviso>{error}</Aviso>}
      {!datos ? (
        !error && <Cargando />
      ) : (
        <>
          <Tabla
            cabecera={
              <>
                <Th>Mes</Th>
                <Th derecha>IVA débito</Th>
                <Th derecha>IVA crédito</Th>
                <Th derecha>Remanente anterior</Th>
                <Th derecha>IVA a pagar</Th>
                <Th derecha>Remanente que pasa</Th>
              </>
            }
            pie={
              <tr>
                <td className={celda}>Total del año</td>
                <td className={celdaMonto}>{formatearPesos(suma((m) => m.debito))}</td>
                <td className={celdaMonto}>{formatearPesos(suma((m) => m.credito))}</td>
                <td />
                <td className={celdaMonto}>{formatearPesos(suma((m) => m.aPagar))}</td>
                <td />
              </tr>
            }
          >
            {datos.meses.map((m) => (
              <tr key={m.periodo} className="border-b border-slate-100 last:border-0">
                <td className={celda}>{nombrePeriodo(m.periodo)}</td>
                <td className={celdaMonto}>{formatearPesos(m.debito)}</td>
                <td className={celdaMonto}>{formatearPesos(m.credito)}</td>
                <td className={celdaMonto}>{formatearPesos(m.remanenteAnterior)}</td>
                <td className={celdaMonto}>{m.aPagar > 0 ? <strong>{formatearPesos(m.aPagar)}</strong> : formatearPesos(0)}</td>
                <td className={celdaMonto}>{formatearPesos(m.remanente)}</td>
              </tr>
            ))}
          </Tabla>
          <p className="text-xs text-slate-500">
            Estimación para preparar el F29: débito de ventas menos crédito de compras, con el remanente de los meses anteriores. No incluye el
            reajuste del remanente, PPM ni retenciones. La declaración se hace en el SII.
          </p>
        </>
      )}
    </div>
  );
}

// ─── Por cobrar y por pagar ──────────────────────────────────────────────────

function Antiguedad({ que }: { que: 'cobrar' | 'pagar' }) {
  const { datos, error } = useReporte<{ hoy: string; documentos: DocumentoConSaldo[]; filas: FilaAntiguedad[]; totales: FilaAntiguedad }>(`/reportes/por-${que}`);
  const [detalle, setDetalle] = useState<string | null>(null);
  const tercero = que === 'cobrar' ? 'Cliente' : 'Proveedor';
  const ruta = que === 'cobrar' ? '/ventas' : '/compras';

  return (
    <div className="space-y-4">
      <Filtros exportar={`por-${que}/exportar`}>
        <p className="text-sm text-slate-600">
          {que === 'cobrar' ? 'Facturas emitidas con saldo, después de notas de crédito y cobros.' : 'Facturas de proveedores con saldo, después de notas de crédito y pagos.'} Los días se
          cuentan desde el vencimiento.
        </p>
      </Filtros>
      {error && <Aviso>{error}</Aviso>}
      {!datos ? (
        !error && <Cargando />
      ) : datos.filas.length === 0 ? (
        <p className="text-sm text-slate-500">{que === 'cobrar' ? 'No hay facturas por cobrar.' : 'No hay facturas por pagar.'}</p>
      ) : (
        <Tabla
          cabecera={
            <>
              <Th>{tercero}</Th>
              {TRAMOS_ANTIGUEDAD.map((t) => (
                <Th key={t} derecha>
                  {NOMBRE_TRAMO[t]}
                </Th>
              ))}
              <Th derecha>Total</Th>
            </>
          }
          pie={
            <tr>
              <td className={celda}>Total ({datos.totales.documentos} documentos)</td>
              {TRAMOS_ANTIGUEDAD.map((t) => (
                <td key={t} className={celdaMonto}>
                  {formatearPesos(datos.totales[t])}
                </td>
              ))}
              <td className={celdaMonto}>{formatearPesos(datos.totales.total)}</td>
            </tr>
          }
        >
          {datos.filas.map((f) => (
            <FilaTercero
              key={f.rut}
              fila={f}
              abierta={detalle === f.rut}
              alternar={() => setDetalle(detalle === f.rut ? null : f.rut)}
              documentos={datos.documentos.filter((d) => d.rut === f.rut)}
              hoy={datos.hoy}
              ruta={ruta}
            />
          ))}
        </Tabla>
      )}
    </div>
  );
}

function FilaTercero({
  fila,
  abierta,
  alternar,
  documentos,
  hoy,
  ruta,
}: {
  fila: FilaAntiguedad;
  abierta: boolean;
  alternar: () => void;
  documentos: DocumentoConSaldo[];
  hoy: string;
  ruta: string;
}) {
  const vencido = fila.d1_30 + fila.d31_60 + fila.d61_90 + fila.mas_90;
  return (
    <>
      <tr className="border-b border-slate-100">
        <td className={celda}>
          <button className="text-left text-sky-700 hover:underline" onClick={alternar}>
            {fila.razonSocial}
          </button>
          <span className="block text-xs text-slate-500">
            {fila.rut ? formatearRut(fila.rut) : ''} · {fila.documentos} {fila.documentos === 1 ? 'documento' : 'documentos'}
            {vencido > 0 && ' · '}
            {vencido > 0 && <span className="text-red-700">{formatearPesos(vencido)} vencido</span>}
          </span>
        </td>
        {TRAMOS_ANTIGUEDAD.map((t) => (
          <td key={t} className={`${celdaMonto} ${t !== 'por_vencer' && fila[t] > 0 ? 'text-red-700' : ''}`}>
            {fila[t] ? formatearPesos(fila[t]) : ''}
          </td>
        ))}
        <td className={`${celdaMonto} font-medium`}>{formatearPesos(fila.total)}</td>
      </tr>
      {abierta &&
        documentos.map((d) => {
          const dias = diasDeAtraso(d.fechaVencimiento, hoy);
          return (
            <tr key={d.id} className="border-b border-slate-100 bg-slate-50 text-slate-600">
              <td className={`${celda} pl-8`} colSpan={3}>
                <Link className="text-sky-700 hover:underline" to={`${ruta}/${d.id}`}>
                  Factura N° {d.folio}
                </Link>{' '}
                del {formatearDia(d.fecha)}
                {d.fechaVencimiento && `, vence el ${formatearDia(d.fechaVencimiento)}`}
              </td>
              <td className={celda} colSpan={2}>
                {dias > 0 ? <span className="text-red-700">{dias} días de atraso</span> : 'Al día'}
              </td>
              <td className={celdaMonto}>de {formatearPesos(d.total)}</td>
              <td className={celdaMonto}>{formatearPesos(d.saldo)}</td>
            </tr>
          );
        })}
    </>
  );
}

// ─── Estado de resultados y balance general ──────────────────────────────────

function Grupos({ grupos }: { grupos: GrupoCuentas[] }) {
  return (
    <>
      {grupos.map((g) => (
        <tbody key={g.codigo} className="border-b border-slate-100">
          <tr>
            <td className={`${celda} pt-3 font-medium text-slate-700`} colSpan={2}>
              {g.nombre}
            </td>
          </tr>
          {g.cuentas.map((c) => (
            <tr key={c.codigo}>
              <td className={`${celda} py-1 pl-8`}>
                <span className="font-mono text-xs text-slate-500">{c.codigo}</span> {c.nombre}
              </td>
              <td className={`${celdaMonto} py-1`}>
                <Monto valor={c.monto} />
              </td>
            </tr>
          ))}
          <tr>
            <td className={`${celda} pl-8 text-slate-600`}>Total {g.nombre.toLowerCase()}</td>
            <td className={celdaMonto}>
              <Monto valor={g.total} fuerte />
            </td>
          </tr>
        </tbody>
      ))}
    </>
  );
}

function LineaTotal({ texto, valor, resaltar }: { texto: string; valor: number; resaltar?: boolean }) {
  return (
    <tbody>
      <tr className={resaltar ? 'bg-slate-50' : ''}>
        <td className={`${celda} font-semibold`}>{texto}</td>
        <td className={celdaMonto}>
          <Monto valor={valor} fuerte />
        </td>
      </tr>
    </tbody>
  );
}

function Resultados() {
  const anio = hoyIso().slice(0, 4);
  const [desde, setDesde] = useState(`${anio}-01-01`);
  const [hasta, setHasta] = useState(`${anio}-12-31`);
  const q = `desde=${desde}&hasta=${hasta}`;
  const { datos, error } = useReporte<EstadoResultados>(`/reportes/resultados?${q}`);

  return (
    <div className="space-y-4">
      <Filtros exportar={`resultados/exportar?${q}`}>
        <CampoFecha etiqueta="Desde" valor={desde} cambiar={setDesde} />
        <CampoFecha etiqueta="Hasta" valor={hasta} cambiar={setHasta} />
      </Filtros>
      {error && <Aviso>{error}</Aviso>}
      {!datos ? (
        !error && <Cargando />
      ) : (
        <div className="tarjeta max-w-3xl overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <Grupos grupos={datos.ingresos} />
            <LineaTotal texto="Total ingresos" valor={datos.totalIngresos} />
            <tbody>
              <tr>
                <td className={celda}>Costo de ventas</td>
                <td className={celdaMonto}>
                  <Monto valor={-datos.costoVentas} />
                </td>
              </tr>
            </tbody>
            <LineaTotal texto="Margen bruto" valor={datos.margenBruto} resaltar />
            <Grupos grupos={datos.gastos} />
            <LineaTotal texto="Total gastos" valor={-datos.totalGastos} />
            <LineaTotal texto={datos.resultado >= 0 ? 'Utilidad del período' : 'Pérdida del período'} valor={datos.resultado} resaltar />
          </table>
          <p className="px-4 py-3 text-xs text-slate-500">
            Sale de los asientos vigentes. Las ventas, compras y el costo de lo vendido aparecen una vez centralizados en Contabilidad.
          </p>
        </div>
      )}
    </div>
  );
}

function BalanceGeneral() {
  // Al cierre del mes, porque la centralización deja sus asientos el último día.
  const [hasta, setHasta] = useState(limitesPeriodo(hoyIso().slice(0, 7)).hasta);
  const { datos, error } = useReporte<Balance>(`/reportes/balance-general?hasta=${hasta}`);
  const cuadra = datos ? datos.totalActivo === datos.totalPasivoPatrimonio : false;

  return (
    <div className="space-y-4">
      <Filtros exportar={`balance-general/exportar?hasta=${hasta}`}>
        <CampoFecha etiqueta="Al" valor={hasta} cambiar={setHasta} />
        {datos && <Insignia tono={cuadra ? 'verde' : 'gris'}>{cuadra ? 'Cuadra' : 'No cuadra'}</Insignia>}
      </Filtros>
      {error && <Aviso>{error}</Aviso>}
      {!datos ? (
        !error && <Cargando />
      ) : (
        <>
          {!cuadra && (
            <Aviso tipo="info">
              Activo y pasivo más patrimonio difieren en {formatearPesos(datos.totalActivo - datos.totalPasivoPatrimonio)}. Revisa en el balance de 8 columnas las
              cuentas sin tipo o con saldo al revés.
            </Aviso>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="tarjeta overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <Grupos grupos={datos.activo} />
                <LineaTotal texto="Total activo" valor={datos.totalActivo} resaltar />
              </table>
            </div>
            <div className="tarjeta overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <Grupos grupos={datos.pasivo} />
                <LineaTotal texto="Total pasivo" valor={datos.totalPasivo} />
                <Grupos grupos={datos.patrimonio} />
                {datos.resultadoAnteriorSinCerrar !== 0 && (
                  <tbody>
                    <tr>
                      <td className={celda}>Resultados de años anteriores sin cerrar</td>
                      <td className={celdaMonto}>
                        <Monto valor={datos.resultadoAnteriorSinCerrar} />
                      </td>
                    </tr>
                  </tbody>
                )}
                <tbody>
                  <tr>
                    <td className={celda}>Resultado del ejercicio</td>
                    <td className={celdaMonto}>
                      <Monto valor={datos.resultadoEjercicio} />
                    </td>
                  </tr>
                </tbody>
                <LineaTotal texto="Total patrimonio" valor={datos.totalPatrimonio} />
                <LineaTotal texto="Total pasivo y patrimonio" valor={datos.totalPasivoPatrimonio} resaltar />
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
