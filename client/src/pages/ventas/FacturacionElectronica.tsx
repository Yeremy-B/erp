import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ErrorApi, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Campo, Cargando, Titulo } from '../../components/ui.tsx';
import {
  NOMBRE_AMBIENTE_DTE,
  NOMBRE_ESTADO_DTE,
  NOMBRE_PROVEEDOR_DTE,
  NOMBRE_TIPO_DTE,
  PROVEEDORES_DTE,
  type AmbienteDte,
  type ConfiguracionDte,
  type EstadoDte,
  type ProveedorDte,
  type TipoDte,
} from '../../../../shared/dte.ts';
import { NOMBRE_DOCUMENTO_VENTA, type TipoDocumentoVenta } from '../../../../shared/ventas.ts';
import { formatearDia, formatearPesos, hoyIso } from '../../../../shared/formato.ts';

interface Respuesta {
  configuracion: ConfiguracionDte | null;
  disponibles: ProveedorDte[];
}

interface Emision {
  documentoId: number;
  tipo: TipoDocumentoVenta;
  folio: number;
  fecha: string;
  clienteRazonSocial: string | null;
  total: number;
  ambiente: AmbienteDte;
  tipoDte: TipoDte;
  folioDte: number | null;
  estado: EstadoDte;
  mensaje: string | null;
}

interface Formulario {
  proveedor: ProveedorDte;
  giro: string;
  actecos: string;
  codigoSucursal: string;
  resolucionNumero: string;
  resolucionFecha: string;
}

function aFormulario(c: ConfiguracionDte | null): Formulario {
  return {
    proveedor: c?.proveedor ?? 'simulado',
    giro: c?.giro ?? '',
    actecos: c?.actecos.join(', ') ?? '',
    codigoSucursal: c?.codigoSucursal ? String(c.codigoSucursal) : '',
    resolucionNumero: c ? String(c.resolucionNumero) : '0',
    resolucionFecha: c?.resolucionFecha ?? hoyIso(),
  };
}

/** Configuración para emitir DTE y lista de las últimas emisiones. */
export function FacturacionElectronica() {
  const { sesion } = useSesion();
  const esAdmin = sesion?.empresaActiva?.rol === 'administrador';
  const [datos, setDatos] = useState<Respuesta | null>(null);
  const [form, setForm] = useState<Formulario | null>(null);
  const [emisiones, setEmisiones] = useState<Emision[] | null>(null);
  const [error, setError] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [guardado, setGuardado] = useState(false);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    api
      .get<Respuesta>('/dte/configuracion')
      .then((r) => {
        setDatos(r);
        setForm(aFormulario(r.configuracion));
      })
      .catch((err) => setError({ mensaje: mensajeDeError(err) }));
    api
      .get<Emision[]>('/dte/emisiones')
      .then(setEmisiones)
      .catch((err) => setError({ mensaje: mensajeDeError(err) }));
  }, []);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setEnviando(true);
    setError(null);
    setGuardado(false);
    try {
      const r = await api.put<Respuesta>('/dte/configuracion', {
        proveedor: form.proveedor,
        giro: form.giro,
        actecos: form.actecos
          .split(/[,\s]+/)
          .filter(Boolean)
          .map(Number),
        codigoSucursal: form.codigoSucursal ? Number(form.codigoSucursal) : null,
        resolucionNumero: Number(form.resolucionNumero || 0),
        resolucionFecha: form.resolucionFecha,
      });
      setDatos(r);
      setForm(aFormulario(r.configuracion));
      setGuardado(true);
    } catch (err) {
      setError({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setEnviando(false);
    }
  }

  if (!datos || !form) return error ? <Aviso>{error.mensaje}</Aviso> : <Cargando />;
  const errorDe = (campo: string) => (error?.campo?.startsWith(campo) ? error.mensaje : undefined);
  const cambiar = (campo: keyof Formulario) => (e: { target: { value: string } }) => setForm({ ...form, [campo]: e.target.value });

  return (
    <div className="max-w-5xl space-y-6">
      <Titulo descripcion="El sistema arma cada documento con el formato del SII y lo entrega a un proveedor autorizado, que lo firma con el certificado de la empresa. Por ahora solo en simulación o en el ambiente de pruebas del SII.">
        Facturación electrónica
      </Titulo>

      <form onSubmit={guardar} className="tarjeta space-y-4">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Cómo se emite</span>
          <select className="campo" value={form.proveedor} disabled={!esAdmin} onChange={cambiar('proveedor')}>
            {PROVEEDORES_DTE.map((p) => (
              <option key={p} value={p} disabled={!datos.disponibles.includes(p)}>
                {NOMBRE_PROVEEDOR_DTE[p]}
                {datos.disponibles.includes(p) ? '' : ' (faltan credenciales en el servidor)'}
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500">
            La simulación genera el XML sin firma y no sale del sistema. Para LibreDTE, la empresa necesita cuenta allí con su certificado
            digital y folios de prueba, y el servidor el hash de la API en LIBREDTE_HASH.
          </span>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo etiqueta="Giro en el DTE" required maxLength={80} value={form.giro} onChange={cambiar('giro')} disabled={!esAdmin} error={errorDe('giro')} ayuda="Hasta 80 caracteres." />
          <Campo
            etiqueta="Códigos de actividad (SII)"
            required
            value={form.actecos}
            onChange={cambiar('actecos')}
            disabled={!esAdmin}
            error={errorDe('actecos')}
            ayuda="6 dígitos cada uno, separados por coma. Están en tu carpeta tributaria."
          />
          <Campo etiqueta="Código de sucursal SII" inputMode="numeric" value={form.codigoSucursal} onChange={cambiar('codigoSucursal')} disabled={!esAdmin} error={errorDe('codigoSucursal')} ayuda="Solo si emites desde una sucursal registrada." />
          <div className="grid grid-cols-2 gap-4">
            <Campo etiqueta="N° de resolución" inputMode="numeric" value={form.resolucionNumero} onChange={cambiar('resolucionNumero')} disabled={!esAdmin} error={errorDe('resolucionNumero')} ayuda="En pruebas es 0." />
            <Campo etiqueta="Fecha de resolución" type="date" value={form.resolucionFecha} onChange={cambiar('resolucionFecha')} disabled={!esAdmin} error={errorDe('resolucionFecha')} />
          </div>
        </div>
        {error && <Aviso>{error.mensaje}</Aviso>}
        {guardado && <Aviso tipo="exito">Configuración guardada.</Aviso>}
        {esAdmin ? (
          <button className="boton" disabled={enviando}>
            {enviando ? 'Guardando…' : 'Guardar'}
          </button>
        ) : (
          <p className="text-sm text-slate-500">Solo el administrador cambia esta configuración.</p>
        )}
      </form>

      <div>
        <h2 className="mb-3 text-lg font-semibold text-slate-900">Últimas emisiones</h2>
        {!emisiones ? (
          <Cargando />
        ) : emisiones.length === 0 ? (
          <p className="text-sm text-slate-500">Aún no se emite ningún documento. Se emite desde cada venta, con el botón Emitir ante el SII.</p>
        ) : (
          <div className="tarjeta overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Fecha</th>
                  <th className="px-4 py-2 font-medium">DTE</th>
                  <th className="px-4 py-2 font-medium">Documento interno</th>
                  <th className="px-4 py-2 font-medium">Cliente</th>
                  <th className="px-4 py-2 text-right font-medium">Total</th>
                  <th className="px-4 py-2 font-medium">Estado</th>
                </tr>
              </thead>
              <tbody>
                {emisiones.map((e) => (
                  <tr key={e.documentoId} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-2 whitespace-nowrap">{formatearDia(e.fecha)}</td>
                    <td className="px-4 py-2">
                      {NOMBRE_TIPO_DTE[e.tipoDte]}
                      {e.folioDte ? ` N° ${e.folioDte}` : ''}
                      <span className="ml-2 text-xs text-slate-500">{NOMBRE_AMBIENTE_DTE[e.ambiente]}</span>
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      <Link className="text-sky-700 hover:underline" to={`/ventas/${e.documentoId}`}>
                        {NOMBRE_DOCUMENTO_VENTA[e.tipo]} N° {e.folio}
                      </Link>
                    </td>
                    <td className="px-4 py-2">{e.clienteRazonSocial ?? 'Sin cliente'}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">{formatearPesos(e.total)}</td>
                    <td className="px-4 py-2" title={e.mensaje ?? undefined}>
                      {NOMBRE_ESTADO_DTE[e.estado]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
