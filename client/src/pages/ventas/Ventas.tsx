import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { NOMBRE_DOCUMENTO_VENTA, TIPOS_DOCUMENTO_VENTA, type TipoDocumentoVenta } from '../../../../shared/ventas.ts';
import { formatearDia, formatearPesos } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { puedeEmitir, type DocumentoResumen } from './tipos.ts';

export function Ventas() {
  const { sesion } = useSesion();
  const rol = sesion?.empresaActiva?.rol;
  const [lista, setLista] = useState<DocumentoResumen[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tipo, setTipo] = useState<TipoDocumentoVenta | ''>('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [buscar, setBuscar] = useState('');

  const consulta = new URLSearchParams();
  if (tipo) consulta.set('tipo', tipo);
  if (desde) consulta.set('desde', desde);
  if (hasta) consulta.set('hasta', hasta);
  if (buscar.trim()) consulta.set('buscar', buscar.trim());
  const q = consulta.toString();

  const cargar = useCallback(() => {
    setError(null);
    api
      .get<DocumentoResumen[]>(`/ventas${q ? `?${q}` : ''}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [q]);
  useEffect(() => {
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [cargar]);

  return (
    <div className="max-w-6xl space-y-6">
      <Titulo descripcion="Cotizaciones, facturas, boletas y notas de crédito. Se registran como documentos internos y desde cada uno se emite ante el SII, por ahora en simulación o en el ambiente de pruebas.">
        Ventas
      </Titulo>

      {error && <Aviso>{error}</Aviso>}

      <div className="flex flex-wrap items-end gap-2">
        <label className="block space-y-1">
          <span className="text-sm text-slate-600">Documento</span>
          <select className="campo w-44" value={tipo} onChange={(e) => setTipo(e.target.value as TipoDocumentoVenta | '')}>
            <option value="">Todos</option>
            {TIPOS_DOCUMENTO_VENTA.map((t) => (
              <option key={t} value={t}>
                {NOMBRE_DOCUMENTO_VENTA[t]}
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
        <input
          className="campo w-64"
          placeholder="Cliente, RUT o folio"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
        />
        <div className="ml-auto flex flex-wrap gap-2">
          {lista && lista.length > 0 && (
            <a className="boton-secundario" href={`/api/ventas/exportar${q ? `?${q}` : ''}`} download>
              Exportar Excel
            </a>
          )}
          {puedeEmitir(rol, 'cotizacion') && (
            <>
              <Link className="boton-secundario" to="/ventas/nuevo?tipo=cotizacion">
                Nueva cotización
              </Link>
              <Link className="boton" to="/ventas/nuevo?tipo=factura">
                Nueva venta
              </Link>
            </>
          )}
        </div>
      </div>

      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">
          {q ? 'Ningún documento coincide con el filtro.' : 'Aún no hay ventas. Parte con una cotización o una venta nueva.'}
        </p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Fecha</th>
                <th className="px-4 py-2 font-medium">Documento</th>
                <th className="px-4 py-2 font-medium">Cliente</th>
                <th className="px-4 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((d) => (
                <tr key={d.id} className={`border-b border-slate-100 last:border-0 ${d.estado === 'anulado' ? 'text-slate-400' : ''}`}>
                  <td className="px-4 py-2 whitespace-nowrap">{formatearDia(d.fecha)}</td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    <Link className="text-sky-700 hover:underline" to={`/ventas/${d.id}`}>
                      {NOMBRE_DOCUMENTO_VENTA[d.tipo]} N° {d.folio}
                    </Link>{' '}
                    {d.estado === 'anulado' && <Insignia>Anulada</Insignia>}
                    {d.folioDte && d.estadoDte !== 'error' && <Insignia tono="azul">SII {d.folioDte}</Insignia>}
                  </td>
                  <td className="px-4 py-2">
                    {d.clienteRazonSocial ?? 'Sin cliente'}
                    {d.clienteRut && <span className="ml-2 text-slate-500">{formatearRut(d.clienteRut)}</span>}
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    {d.tipo === 'nota_credito' ? '−' : ''}
                    {formatearPesos(d.total)}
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
