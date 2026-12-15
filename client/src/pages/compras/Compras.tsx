import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { NOMBRE_DOCUMENTO_COMPRA, TIPOS_DOCUMENTO_COMPRA, type TipoDocumentoCompra } from '../../../../shared/compras.ts';
import { formatearDia, formatearPesos } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { puedeRegistrarCompras, type CompraResumen } from './tipos.ts';

type Pestana = 'documentos' | 'por-pagar';

export function Compras() {
  const { sesion } = useSesion();
  const rol = sesion?.empresaActiva?.rol;
  const [parametros, setParametros] = useSearchParams();
  const pestana: Pestana = parametros.get('ver') === 'por-pagar' ? 'por-pagar' : 'documentos';

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <Titulo descripcion="Facturas y notas de crédito de tus proveedores, lo que se les debe y lo que ya se pagó.">Compras</Titulo>
        {puedeRegistrarCompras(rol) && (
          <Link className="boton ml-auto" to="/compras/nueva">
            Registrar compra
          </Link>
        )}
      </div>
      <div className="flex gap-1 border-b border-slate-200">
        {(
          [
            ['documentos', 'Documentos'],
            ['por-pagar', 'Por pagar'],
          ] as const
        ).map(([clave, nombre]) => (
          <button
            key={clave}
            className={`-mb-px border-b-2 px-4 py-2 text-sm ${pestana === clave ? 'border-sky-700 font-medium text-sky-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
            onClick={() => setParametros(clave === 'documentos' ? {} : { ver: clave })}
          >
            {nombre}
          </button>
        ))}
      </div>
      {pestana === 'documentos' ? <ListaCompras /> : <PorPagar />}
    </div>
  );
}

function ListaCompras() {
  const [lista, setLista] = useState<CompraResumen[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tipo, setTipo] = useState<TipoDocumentoCompra | ''>('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [buscar, setBuscar] = useState('');
  const [pendientes, setPendientes] = useState(false);

  const consulta = new URLSearchParams();
  if (tipo) consulta.set('tipo', tipo);
  if (desde) consulta.set('desde', desde);
  if (hasta) consulta.set('hasta', hasta);
  if (buscar.trim()) consulta.set('buscar', buscar.trim());
  if (pendientes) consulta.set('pendientes', '1');
  const q = consulta.toString();

  const cargar = useCallback(() => {
    setError(null);
    api
      .get<CompraResumen[]>(`/compras${q ? `?${q}` : ''}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [q]);
  useEffect(() => {
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [cargar]);

  return (
    <div className="space-y-4">
      {error && <Aviso>{error}</Aviso>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Documento</span>
          <select className="campo w-56" value={tipo} onChange={(e) => setTipo(e.target.value as TipoDocumentoCompra | '')}>
            <option value="">Todos</option>
            {TIPOS_DOCUMENTO_COMPRA.map((t) => (
              <option key={t} value={t}>
                {NOMBRE_DOCUMENTO_COMPRA[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Desde</span>
          <input className="campo w-40" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Hasta</span>
          <input className="campo w-40" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </label>
        <input className="campo w-64" placeholder="Proveedor, RUT o folio" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
          <input type="checkbox" className="h-4 w-4" checked={pendientes} onChange={(e) => setPendientes(e.target.checked)} />
          Solo con saldo
        </label>
        {lista && lista.length > 0 && (
          <a className="boton-secundario ml-auto" href={`/api/compras/exportar${q ? `?${q}` : ''}`} download>
            Exportar libro de compras
          </a>
        )}
      </div>

      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">
          {q ? 'Ningún documento coincide con el filtro.' : 'Aún no hay compras. Registra la primera factura de un proveedor.'}
        </p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Fecha</th>
                <th className="px-4 py-2 font-medium">Documento</th>
                <th className="px-4 py-2 font-medium">Proveedor</th>
                <th className="px-4 py-2 text-right font-medium">Total</th>
                <th className="px-4 py-2 text-right font-medium">Saldo</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((d) => (
                <tr key={d.id} className={`border-b border-slate-100 last:border-0 ${d.estado === 'anulado' ? 'text-slate-400' : ''}`}>
                  <td className="px-4 py-2 whitespace-nowrap">{formatearDia(d.fecha)}</td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    <Link className="text-sky-700 hover:underline" to={`/compras/${d.id}`}>
                      {d.tipo === 'factura' ? 'Factura' : 'Nota de crédito'} N° {d.folio}
                    </Link>{' '}
                    {d.estado === 'anulado' && <Insignia>Anulada</Insignia>}
                  </td>
                  <td className="px-4 py-2">
                    {d.proveedorRazonSocial}
                    <span className="ml-2 text-slate-500">{formatearRut(d.proveedorRut)}</span>
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    {d.tipo === 'nota_credito' ? '−' : ''}
                    {formatearPesos(d.total)}
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    {d.tipo === 'factura' && d.estado === 'registrado' ? (
                      d.saldo === 0 ? (
                        <Insignia tono="verde">Pagada</Insignia>
                      ) : d.saldo < 0 ? (
                        `A favor ${formatearPesos(-d.saldo)}`
                      ) : (
                        formatearPesos(d.saldo)
                      )
                    ) : (
                      ''
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(hasta) - Date.parse(desde)) / 86_400_000);
}

/** Saldos por proveedor, separando lo vencido de lo que vence más adelante. */
function PorPagar() {
  const [datos, setDatos] = useState<{ hoy: string; documentos: CompraResumen[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<number | null>(null);

  useEffect(() => {
    api
      .get<{ hoy: string; documentos: CompraResumen[] }>('/compras/por-pagar')
      .then(setDatos)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);

  const grupos = useMemo(() => {
    if (!datos) return [];
    const porProveedor = new Map<number, { terceroId: number; rut: string; razonSocial: string; vencido: number; porVencer: number; documentos: CompraResumen[] }>();
    for (const d of datos.documentos) {
      const g = porProveedor.get(d.terceroId) ?? { terceroId: d.terceroId, rut: d.proveedorRut, razonSocial: d.proveedorRazonSocial, vencido: 0, porVencer: 0, documentos: [] };
      if (d.fechaVencimiento && d.fechaVencimiento < datos.hoy) g.vencido += d.saldo;
      else g.porVencer += d.saldo;
      g.documentos.push(d);
      porProveedor.set(d.terceroId, g);
    }
    return [...porProveedor.values()].sort((a, b) => b.vencido - a.vencido || b.vencido + b.porVencer - (a.vencido + a.porVencer));
  }, [datos]);

  if (error) return <Aviso>{error}</Aviso>;
  if (!datos) return <Cargando />;
  if (grupos.length === 0) return <p className="text-sm text-slate-500">No hay facturas de compra con saldo por pagar.</p>;

  const totalVencido = grupos.reduce((s, g) => s + g.vencido, 0);
  const totalPorVencer = grupos.reduce((s, g) => s + g.porVencer, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-6">
        <div>
          <p className="text-sm text-slate-600">Vencido</p>
          <p className={`text-xl font-semibold ${totalVencido > 0 ? 'text-red-700' : 'text-slate-900'}`}>{formatearPesos(totalVencido)}</p>
        </div>
        <div>
          <p className="text-sm text-slate-600">Por vencer</p>
          <p className="text-xl font-semibold text-slate-900">{formatearPesos(totalPorVencer)}</p>
        </div>
        <a className="boton-secundario ml-auto" href="/api/compras/por-pagar/exportar" download>
          Exportar Excel
        </a>
      </div>
      <div className="tarjeta overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2 font-medium">Proveedor</th>
              <th className="px-4 py-2 text-right font-medium">Facturas</th>
              <th className="px-4 py-2 text-right font-medium">Vencido</th>
              <th className="px-4 py-2 text-right font-medium">Por vencer</th>
              <th className="px-4 py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <FilaProveedor
                key={g.terceroId}
                grupo={g}
                hoy={datos.hoy}
                abierto={abierto === g.terceroId}
                alternar={() => setAbierto(abierto === g.terceroId ? null : g.terceroId)}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FilaProveedor({
  grupo,
  hoy,
  abierto,
  alternar,
}: {
  grupo: { rut: string; razonSocial: string; vencido: number; porVencer: number; documentos: CompraResumen[] };
  hoy: string;
  abierto: boolean;
  alternar: () => void;
}) {
  return (
    <>
      <tr className="border-b border-slate-100">
        <td className="px-4 py-2">
          <button className="text-left text-sky-700 hover:underline" onClick={alternar} aria-expanded={abierto}>
            {abierto ? '▾' : '▸'} {grupo.razonSocial}
          </button>
          <span className="ml-2 text-slate-500">{formatearRut(grupo.rut)}</span>
        </td>
        <td className="px-4 py-2 text-right">{grupo.documentos.length}</td>
        <td className={`px-4 py-2 text-right whitespace-nowrap ${grupo.vencido > 0 ? 'text-red-700' : ''}`}>{formatearPesos(grupo.vencido)}</td>
        <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(grupo.porVencer)}</td>
        <td className="px-4 py-2 text-right font-medium whitespace-nowrap">{formatearPesos(grupo.vencido + grupo.porVencer)}</td>
      </tr>
      {abierto &&
        grupo.documentos.map((d) => {
          const atraso = d.fechaVencimiento && d.fechaVencimiento < hoy ? diasEntre(d.fechaVencimiento, hoy) : 0;
          return (
            <tr key={d.id} className="border-b border-slate-100 bg-slate-50/60 text-slate-700">
              <td className="py-2 pr-4 pl-10">
                <Link className="text-sky-700 hover:underline" to={`/compras/${d.id}`}>
                  Factura N° {d.folio}
                </Link>{' '}
                del {formatearDia(d.fecha)}
              </td>
              <td className="px-4 py-2 text-right whitespace-nowrap" colSpan={2}>
                {d.fechaVencimiento ? (
                  atraso > 0 ? (
                    <span className="text-red-700">
                      Venció el {formatearDia(d.fechaVencimiento)} ({atraso} {atraso === 1 ? 'día' : 'días'})
                    </span>
                  ) : (
                    `Vence el ${formatearDia(d.fechaVencimiento)}`
                  )
                ) : (
                  'Sin vencimiento'
                )}
              </td>
              <td className="px-4 py-2 text-right whitespace-nowrap text-slate-500">de {formatearPesos(d.total)}</td>
              <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(d.saldo)}</td>
            </tr>
          );
        })}
    </>
  );
}
