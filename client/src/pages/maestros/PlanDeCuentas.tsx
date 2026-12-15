import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ErrorApi, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { ImportarExcel } from '../../components/ImportarExcel.tsx';
import { Aviso, Campo, Cargando, Casilla, Insignia, Titulo } from '../../components/ui.tsx';
import {
  NOMBRE_TIPO_CUENTA,
  TIPOS_CUENTA,
  nivelDeCodigo,
  type TipoCuenta,
} from '../../../../shared/contabilidad.ts';

interface Cuenta {
  id: number;
  codigo: string;
  nombre: string;
  tipo: TipoCuenta;
  imputable: boolean;
  activa: boolean;
}

const vacia = { codigo: '', nombre: '', tipo: 'activo' as TipoCuenta, imputable: true, activa: true };

export function PlanDeCuentas() {
  const { sesion } = useSesion();
  const rol = sesion?.empresaActiva?.rol;
  const puedeEditar = rol === 'administrador' || rol === 'contabilidad';
  const [lista, setLista] = useState<Cuenta[] | null>(null);
  const [buscar, setBuscar] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<(typeof vacia & { id?: number }) | null>(null);
  const [errorCampo, setErrorCampo] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [verImportar, setVerImportar] = useState(false);

  const cargar = useCallback(() => {
    api
      .get<Cuenta[]>('/cuentas')
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);
  useEffect(cargar, [cargar]);

  async function cargarPlanBase() {
    setError(null);
    try {
      setLista(await api.post<Cuenta[]>('/cuentas/plan-base'));
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!editando) return;
    setGuardando(true);
    setErrorCampo(null);
    const { id, ...datos } = editando;
    try {
      if (id) await api.put(`/cuentas/${id}`, datos);
      else await api.post('/cuentas', datos);
      setEditando(null);
      cargar();
    } catch (err) {
      setErrorCampo({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setGuardando(false);
    }
  }

  async function eliminar(c: Cuenta) {
    if (!window.confirm(`¿Eliminar la cuenta ${c.codigo} ${c.nombre}?`)) return;
    try {
      await api.delete(`/cuentas/${c.id}`);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  const filtro = buscar.trim().toLowerCase();
  const visibles = (lista ?? []).filter(
    (c) => !filtro || c.codigo.toLowerCase().startsWith(filtro) || c.nombre.toLowerCase().includes(filtro),
  );

  return (
    <div className="max-w-5xl space-y-6">
      <Titulo descripcion="Las cuentas imputables reciben movimientos; las de grupo solo ordenan el plan.">
        Plan de cuentas
      </Titulo>

      {error && <Aviso>{error}</Aviso>}

      <div className="flex flex-wrap items-center gap-2">
        <input
          className="campo w-64"
          placeholder="Buscar por código o nombre"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
        />
        <div className="ml-auto flex flex-wrap gap-2">
          {puedeEditar && (
            <>
              <button className="boton-secundario" onClick={() => setVerImportar((v) => !v)}>
                Importar Excel
              </button>
              <button className="boton" onClick={() => setEditando({ ...vacia })}>
                Nueva cuenta
              </button>
            </>
          )}
          {lista && lista.length > 0 && (
            <a className="boton-secundario" href="/api/cuentas/exportar" download>
              Exportar Excel
            </a>
          )}
        </div>
      </div>

      {verImportar && puedeEditar && (
        <ImportarExcel
          ruta="/cuentas/importar"
          plantilla="/cuentas/plantilla"
          descripcion="Columnas: Código, Nombre, Tipo (Activo, Pasivo, Patrimonio, Pérdida o Ganancia), Imputable y Activa (Sí o No). Las cuentas con un código que ya existe se actualizan."
          alTerminar={cargar}
        />
      )}

      {editando && (
        <form onSubmit={guardar} className="tarjeta space-y-4">
          <h2 className="font-medium text-slate-900">{editando.id ? 'Editar cuenta' : 'Nueva cuenta'}</h2>
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr_14rem]">
            <Campo
              etiqueta="Código"
              required
              value={editando.codigo}
              maxLength={30}
              placeholder="1.1.01"
              error={errorCampo?.campo === 'codigo' ? errorCampo.mensaje : undefined}
              onChange={(e) => setEditando({ ...editando, codigo: e.target.value })}
            />
            <Campo
              etiqueta="Nombre"
              required
              value={editando.nombre}
              maxLength={150}
              error={errorCampo?.campo === 'nombre' ? errorCampo.mensaje : undefined}
              onChange={(e) => setEditando({ ...editando, nombre: e.target.value })}
            />
            <label className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">Tipo</span>
              <select
                className="campo"
                value={editando.tipo}
                onChange={(e) => setEditando({ ...editando, tipo: e.target.value as TipoCuenta })}
              >
                {TIPOS_CUENTA.map((t) => (
                  <option key={t} value={t}>
                    {NOMBRE_TIPO_CUENTA[t]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-6">
            <Casilla
              etiqueta="Imputable (recibe movimientos)"
              marcada={editando.imputable}
              cambiar={(v) => setEditando({ ...editando, imputable: v })}
            />
            <Casilla etiqueta="Activa" marcada={editando.activa} cambiar={(v) => setEditando({ ...editando, activa: v })} />
          </div>
          {errorCampo && !['codigo', 'nombre'].includes(errorCampo.campo ?? '') && <Aviso>{errorCampo.mensaje}</Aviso>}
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
        <div className="tarjeta space-y-3">
          <p className="text-sm text-slate-700">Esta empresa aún no tiene plan de cuentas.</p>
          {puedeEditar ? (
            <p className="text-sm text-slate-600">
              Puedes importar el tuyo desde Excel o{' '}
              <button className="text-sky-700 underline" onClick={() => void cargarPlanBase()}>
                partir con un plan base para pymes
              </button>{' '}
              y ajustarlo después.
            </p>
          ) : (
            <p className="text-sm text-slate-600">Pídele a administración o contabilidad que lo cargue.</p>
          )}
        </div>
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Código</th>
                <th className="px-4 py-2 font-medium">Nombre</th>
                <th className="px-4 py-2 font-medium">Tipo</th>
                <th className="px-4 py-2 font-medium" />
                {puedeEditar && <th className="px-4 py-2" />}
              </tr>
            </thead>
            <tbody>
              {visibles.map((c) => (
                <tr key={c.id} className={`border-b border-slate-100 last:border-0 ${c.activa ? '' : 'text-slate-400'}`}>
                  <td className="px-4 py-1.5 font-mono whitespace-nowrap">{c.codigo}</td>
                  <td
                    className={`px-4 py-1.5 ${c.imputable ? '' : 'font-semibold'}`}
                    style={{ paddingLeft: `${1 + (nivelDeCodigo(c.codigo) - 1) * 1.25}rem` }}
                  >
                    {c.nombre}
                  </td>
                  <td className="px-4 py-1.5 whitespace-nowrap">{NOMBRE_TIPO_CUENTA[c.tipo]}</td>
                  <td className="space-x-1 px-4 py-1.5 whitespace-nowrap">
                    {!c.imputable && <Insignia>Grupo</Insignia>}
                    {!c.activa && <Insignia>Inactiva</Insignia>}
                  </td>
                  {puedeEditar && (
                    <td className="space-x-3 px-4 py-1.5 text-right whitespace-nowrap">
                      <button
                        className="text-sky-700 hover:underline"
                        onClick={() => {
                          setErrorCampo(null);
                          setEditando({ ...c });
                        }}
                      >
                        Editar
                      </button>
                      <button className="text-red-700 hover:underline" onClick={() => void eliminar(c)}>
                        Eliminar
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {visibles.length === 0 && <p className="p-4 text-sm text-slate-500">Ninguna cuenta coincide con la búsqueda.</p>}
        </div>
      )}
    </div>
  );
}
