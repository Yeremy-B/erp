import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ErrorApi, mensajeDeError } from '../../api.ts';
import { ImportarExcel } from '../../components/ImportarExcel.tsx';
import { Aviso, Campo, Cargando, Casilla, Insignia, Titulo } from '../../components/ui.tsx';
import { formatearRut, validarRut } from '../../../../shared/rut.ts';

interface Tercero {
  id: number;
  rut: string;
  razonSocial: string;
  giro: string | null;
  direccion: string | null;
  comuna: string | null;
  ciudad: string | null;
  email: string | null;
  telefono: string | null;
  esCliente: boolean;
  esProveedor: boolean;
  plazoPagoDias: number;
  activo: boolean;
}

type Formulario = Omit<Tercero, 'id' | 'giro' | 'direccion' | 'comuna' | 'ciudad' | 'email' | 'telefono'> & {
  id?: number;
  giro: string;
  direccion: string;
  comuna: string;
  ciudad: string;
  email: string;
  telefono: string;
};

/** Lista y ficha de clientes o de proveedores. Una misma empresa puede ser ambas cosas. */
export function Terceros({ tipo }: { tipo: 'cliente' | 'proveedor' }) {
  const plural = tipo === 'cliente' ? 'Clientes' : 'Proveedores';
  const [lista, setLista] = useState<Tercero[] | null>(null);
  const [buscar, setBuscar] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<Formulario | null>(null);
  const [errorCampo, setErrorCampo] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [verImportar, setVerImportar] = useState(false);

  const cargar = useCallback(() => {
    const q = new URLSearchParams({ tipo });
    if (buscar.trim()) q.set('buscar', buscar.trim());
    api
      .get<Tercero[]>(`/terceros?${q}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [tipo, buscar]);
  useEffect(() => {
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [cargar]);
  useEffect(() => {
    setEditando(null);
    setVerImportar(false);
  }, [tipo]);

  function nuevo() {
    setErrorCampo(null);
    setEditando({
      rut: '',
      razonSocial: '',
      giro: '',
      direccion: '',
      comuna: '',
      ciudad: '',
      email: '',
      telefono: '',
      esCliente: tipo === 'cliente',
      esProveedor: tipo === 'proveedor',
      plazoPagoDias: 0,
      activo: true,
    });
  }

  function editar(t: Tercero) {
    setErrorCampo(null);
    setEditando({
      ...t,
      rut: formatearRut(t.rut),
      giro: t.giro ?? '',
      direccion: t.direccion ?? '',
      comuna: t.comuna ?? '',
      ciudad: t.ciudad ?? '',
      email: t.email ?? '',
      telefono: t.telefono ?? '',
    });
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!editando) return;
    setGuardando(true);
    setErrorCampo(null);
    const { id, ...datos } = editando;
    try {
      if (id) await api.put(`/terceros/${id}`, datos);
      else await api.post('/terceros', datos);
      setEditando(null);
      cargar();
    } catch (err) {
      setErrorCampo({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setGuardando(false);
    }
  }

  const errorDe = (campo: string) => (errorCampo?.campo === campo ? errorCampo.mensaje : undefined);
  const camposConError = ['rut', 'razonSocial', 'email', 'plazoPagoDias'];
  const cambiar = (cambio: Partial<Formulario>) => editando && setEditando({ ...editando, ...cambio });

  return (
    <div className="max-w-6xl space-y-6">
      <Titulo descripcion={`Los ${plural.toLowerCase()} se usarán en ${tipo === 'cliente' ? 'ventas y cobranza' : 'compras y pagos'}.`}>
        {plural}
      </Titulo>

      {error && <Aviso>{error}</Aviso>}

      <div className="flex flex-wrap items-center gap-2">
        <input
          className="campo w-72"
          placeholder="Buscar por nombre o RUT"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
        />
        <div className="ml-auto flex flex-wrap gap-2">
          <button className="boton-secundario" onClick={() => setVerImportar((v) => !v)}>
            Importar Excel
          </button>
          {lista && lista.length > 0 && (
            <a className="boton-secundario" href={`/api/terceros/exportar?tipo=${tipo}`} download>
              Exportar Excel
            </a>
          )}
          <button className="boton" onClick={nuevo}>
            Nuevo {tipo}
          </button>
        </div>
      </div>

      {verImportar && (
        <ImportarExcel
          ruta="/terceros/importar"
          plantilla="/terceros/plantilla"
          consulta={`como=${tipo}`}
          descripcion={`Columnas obligatorias: RUT y Razón social. Las filas se marcan como ${tipo}; si el RUT ya existe, se actualizan sus datos.`}
          alTerminar={cargar}
        />
      )}

      {editando && (
        <form onSubmit={guardar} className="tarjeta space-y-4">
          <h2 className="font-medium text-slate-900">{editando.id ? editando.razonSocial : `Nuevo ${tipo}`}</h2>
          <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
            <Campo
              etiqueta="RUT"
              required
              value={editando.rut}
              placeholder="12.345.678-5"
              error={errorDe('rut') ?? (editando.rut && !validarRut(editando.rut) ? 'El RUT no es válido' : undefined)}
              onChange={(e) => cambiar({ rut: e.target.value })}
              onBlur={() => validarRut(editando.rut) && cambiar({ rut: formatearRut(editando.rut) })}
            />
            <Campo
              etiqueta="Razón social"
              required
              maxLength={200}
              value={editando.razonSocial}
              error={errorDe('razonSocial')}
              onChange={(e) => cambiar({ razonSocial: e.target.value })}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo etiqueta="Giro" maxLength={200} value={editando.giro} onChange={(e) => cambiar({ giro: e.target.value })} />
            <Campo etiqueta="Dirección" maxLength={200} value={editando.direccion} onChange={(e) => cambiar({ direccion: e.target.value })} />
            <Campo etiqueta="Comuna" maxLength={100} value={editando.comuna} onChange={(e) => cambiar({ comuna: e.target.value })} />
            <Campo etiqueta="Ciudad" maxLength={100} value={editando.ciudad} onChange={(e) => cambiar({ ciudad: e.target.value })} />
            <Campo
              etiqueta="Email"
              type="email"
              maxLength={200}
              value={editando.email}
              error={errorDe('email')}
              onChange={(e) => cambiar({ email: e.target.value })}
            />
            <Campo etiqueta="Teléfono" maxLength={30} value={editando.telefono} onChange={(e) => cambiar({ telefono: e.target.value })} />
            <Campo
              etiqueta="Plazo de pago (días)"
              type="number"
              min={0}
              max={365}
              value={editando.plazoPagoDias}
              error={errorDe('plazoPagoDias')}
              ayuda="0 es al contado"
              onChange={(e) => cambiar({ plazoPagoDias: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })}
            />
          </div>
          <div className="flex flex-wrap gap-6">
            <Casilla etiqueta="Es cliente" marcada={editando.esCliente} cambiar={(v) => cambiar({ esCliente: v })} />
            <Casilla etiqueta="Es proveedor" marcada={editando.esProveedor} cambiar={(v) => cambiar({ esProveedor: v })} />
            <Casilla etiqueta="Activo" marcada={editando.activo} cambiar={(v) => cambiar({ activo: v })} />
          </div>
          {errorCampo && !camposConError.includes(errorCampo.campo ?? '') && <Aviso>{errorCampo.mensaje}</Aviso>}
          <div className="flex gap-2">
            <button className="boton" disabled={guardando}>
              {guardando ? 'Guardando…' : 'Guardar'}
            </button>
            <button type="button" className="boton-secundario" onClick={() => setEditando(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">
          {buscar ? 'Nadie coincide con la búsqueda.' : `Aún no hay ${plural.toLowerCase()}. Agrégalos uno a uno o impórtalos desde Excel.`}
        </p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">RUT</th>
                <th className="px-4 py-2 font-medium">Razón social</th>
                <th className="px-4 py-2 font-medium">Comuna</th>
                <th className="px-4 py-2 font-medium">Contacto</th>
                <th className="px-4 py-2 font-medium">Plazo</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {lista.map((t) => (
                <tr key={t.id} className={`border-b border-slate-100 last:border-0 ${t.activo ? '' : 'text-slate-400'}`}>
                  <td className="px-4 py-2 whitespace-nowrap">{formatearRut(t.rut)}</td>
                  <td className="px-4 py-2">
                    {t.razonSocial}{' '}
                    {t.esCliente && t.esProveedor && <Insignia tono="azul">Cliente y proveedor</Insignia>}{' '}
                    {!t.activo && <Insignia>Inactivo</Insignia>}
                  </td>
                  <td className="px-4 py-2">{t.comuna}</td>
                  <td className="px-4 py-2">{t.email ?? t.telefono}</td>
                  <td className="px-4 py-2 whitespace-nowrap">{t.plazoPagoDias === 0 ? 'Contado' : `${t.plazoPagoDias} días`}</td>
                  <td className="px-4 py-2 text-right">
                    <button className="text-sky-700 hover:underline" onClick={() => editar(t)}>
                      Editar
                    </button>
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
