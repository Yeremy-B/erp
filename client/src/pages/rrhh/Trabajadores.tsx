import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { ImportarExcel } from '../../components/ImportarExcel.tsx';
import { Aviso, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { formatearDia, formatearFecha } from '../../../../shared/formato.ts';
import { formatearRut } from '../../../../shared/rut.ts';
import { nombreCompleto } from '../../../../shared/rrhh.ts';
import type { TrabajadorEnLista } from './tipos.ts';

interface Pendiente {
  id: number;
  trabajadorId: number;
  nombres: string;
  apellidoPaterno: string;
  desde: string;
  hasta: string;
  dias: number;
  comentario: string | null;
  solicitadaEn: string;
}

/** Lista de trabajadores y vacaciones por aprobar. */
export function Trabajadores() {
  const [lista, setLista] = useState<TrabajadorEnLista[] | null>(null);
  const [pendientes, setPendientes] = useState<Pendiente[]>([]);
  const [estado, setEstado] = useState<'activo' | 'desvinculado' | ''>('activo');
  const [buscar, setBuscar] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verImportar, setVerImportar] = useState(false);

  const cargar = useCallback(() => {
    const q = new URLSearchParams();
    if (estado) q.set('estado', estado);
    if (buscar.trim()) q.set('buscar', buscar.trim());
    api
      .get<TrabajadorEnLista[]>(`/rrhh/trabajadores?${q}`)
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, [estado, buscar]);
  useEffect(() => {
    const t = setTimeout(cargar, 250);
    return () => clearTimeout(t);
  }, [cargar]);

  const cargarPendientes = useCallback(() => {
    api
      .get<Pendiente[]>('/rrhh/vacaciones?estado=solicitada')
      .then(setPendientes)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);
  useEffect(cargarPendientes, [cargarPendientes]);

  async function resolver(p: Pendiente, aprobar: boolean) {
    let motivo: string | null = null;
    if (!aprobar) {
      motivo = window.prompt('¿Por qué se rechaza? El trabajador verá este motivo.');
      if (!motivo) return;
    }
    try {
      await api.post(`/rrhh/vacaciones/${p.id}/resolver`, { aprobar, motivo });
      cargarPendientes();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  return (
    <div className="max-w-6xl space-y-6">
      <Titulo descripcion="Fichas, contratos, documentos y vacaciones de cada trabajador.">Recursos humanos</Titulo>
      {error && <Aviso>{error}</Aviso>}

      {pendientes.length > 0 && (
        <div className="tarjeta space-y-3">
          <h2 className="font-medium text-slate-900">Vacaciones por aprobar</h2>
          <ul className="divide-y divide-slate-100">
            {pendientes.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <Link to={`/rrhh/${p.trabajadorId}?pestana=vacaciones`} className="font-medium text-sky-800 hover:underline">
                  {p.nombres} {p.apellidoPaterno}
                </Link>
                <span>
                  {formatearDia(p.desde)} al {formatearDia(p.hasta)} · {String(p.dias).replace('.', ',')} días hábiles
                </span>
                {p.comentario && <span className="text-slate-500">“{p.comentario}”</span>}
                <span className="text-xs text-slate-400">pedidas el {formatearFecha(p.solicitadaEn)}</span>
                <span className="ml-auto flex gap-2">
                  <button className="boton" onClick={() => void resolver(p, true)}>
                    Aprobar
                  </button>
                  <button className="boton-secundario" onClick={() => void resolver(p, false)}>
                    Rechazar
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input className="campo w-72" placeholder="Buscar por nombre, cargo o RUT" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <select className="campo w-auto" value={estado} onChange={(e) => setEstado(e.target.value as typeof estado)} aria-label="Estado">
          <option value="activo">Activos</option>
          <option value="desvinculado">Desvinculados</option>
          <option value="">Todos</option>
        </select>
        <div className="ml-auto flex flex-wrap gap-2">
          <button className="boton-secundario" onClick={() => setVerImportar((v) => !v)}>
            Importar Excel
          </button>
          <a className="boton-secundario" href="/api/rrhh/trabajadores/exportar" download>
            Exportar Excel
          </a>
          <Link className="boton" to="/rrhh/nuevo">
            Nuevo trabajador
          </Link>
        </div>
      </div>

      {verImportar && (
        <ImportarExcel
          ruta="/rrhh/trabajadores/importar"
          plantilla="/rrhh/trabajadores/plantilla"
          descripcion="Columnas obligatorias: RUT, Nombres, Apellido paterno y Fecha de ingreso. Si el RUT ya existe, se actualizan solo las columnas que trae el archivo."
          alTerminar={cargar}
        />
      )}

      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">
          {buscar ? 'Nadie coincide con la búsqueda.' : 'Aún no hay trabajadores. Agrégalos uno a uno o impórtalos desde Excel.'}
        </p>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Nombre</th>
                <th className="px-4 py-2 font-medium">RUT</th>
                <th className="px-4 py-2 font-medium">Cargo</th>
                <th className="px-4 py-2 font-medium">Ingreso</th>
                <th className="px-4 py-2 font-medium">Portal</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((t) => (
                <tr key={t.id} className={`border-b border-slate-100 last:border-0 ${t.estado === 'activo' ? '' : 'text-slate-400'}`}>
                  <td className="px-4 py-2">
                    <Link to={`/rrhh/${t.id}`} className="font-medium text-sky-800 hover:underline">
                      {nombreCompleto(t)}
                    </Link>{' '}
                    {t.estado === 'desvinculado' && <Insignia>Desvinculado{t.fechaTermino ? ` el ${formatearDia(t.fechaTermino)}` : ''}</Insignia>}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">{formatearRut(t.rut)}</td>
                  <td className="px-4 py-2">
                    {t.cargo}
                    {t.area && <span className="text-slate-500"> · {t.area}</span>}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap">{formatearDia(t.fechaIngreso)}</td>
                  <td className="px-4 py-2">{t.tieneAcceso ? <Insignia tono="verde">Con acceso</Insignia> : <span className="text-slate-400">No</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
