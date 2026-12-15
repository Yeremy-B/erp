import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, mensajeDeError } from '../api.ts';
import { useSesion } from '../sesion.tsx';
import { Aviso, Campo, Cargando, Titulo } from '../components/ui.tsx';
import { NOMBRE_ROL, ROLES_INTERNOS, type Rol } from '../../../shared/roles.ts';
import type { UsuarioDeEmpresa } from '../../../shared/tipos.ts';

export function Usuarios() {
  const { sesion } = useSesion();
  const [lista, setLista] = useState<UsuarioDeEmpresa[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [rol, setRol] = useState<Rol>('ventas');
  const [creado, setCreado] = useState<{ email: string; password: string | null } | null>(null);
  const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(() => {
    api
      .get<UsuarioDeEmpresa[]>('/usuarios')
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);
  useEffect(cargar, [cargar]);

  async function crear(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    setCreado(null);
    try {
      const res = await api.post<{ passwordTemporal: string | null }>('/usuarios', { nombre, email, rol });
      setCreado({ email, password: res.passwordTemporal });
      setNombre('');
      setEmail('');
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setEnviando(false);
    }
  }

  async function cambiar(id: number, cambio: { rol?: Rol; activo?: boolean }) {
    setError(null);
    try {
      await api.patch(`/usuarios/${id}`, cambio);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  return (
    <div className="max-w-4xl space-y-6">
      <Titulo descripcion="Quién puede entrar a esta empresa y con qué rol.">Usuarios</Titulo>

      <form onSubmit={crear} className="tarjeta space-y-4">
        <h2 className="font-medium">Agregar usuario</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Campo etiqueta="Nombre" required value={nombre} onChange={(e) => setNombre(e.target.value)} />
          <Campo etiqueta="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <label className="block space-y-1">
            <span className="text-sm font-medium text-slate-700">Rol</span>
            <select className="campo" value={rol} onChange={(e) => setRol(e.target.value as Rol)}>
              {ROLES_INTERNOS.map((r) => (
                <option key={r} value={r}>
                  {NOMBRE_ROL[r]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button className="boton" disabled={enviando}>
          {enviando ? 'Agregando…' : 'Agregar'}
        </button>
        {creado &&
          (creado.password ? (
            <Aviso tipo="exito">
              Usuario creado. Entrégale a {creado.email} esta contraseña temporal; no se volverá a mostrar y deberá
              cambiarla al entrar: <code className="font-mono font-semibold select-all">{creado.password}</code>
            </Aviso>
          ) : (
            <Aviso tipo="exito">
              {creado.email} ya tenía cuenta en el sistema; ahora también puede entrar a esta empresa con su contraseña.
            </Aviso>
          ))}
      </form>

      {error && <Aviso>{error}</Aviso>}

      {!lista ? (
        <Cargando />
      ) : (
        <div className="tarjeta overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">Nombre</th>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Rol</th>
                <th className="px-4 py-2 font-medium">Acceso</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((u) => (
                <tr key={u.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2">
                    {u.nombre}
                    {u.id === sesion?.usuario.id && <span className="ml-1 text-xs text-slate-500">(tú)</span>}
                  </td>
                  <td className="px-4 py-2 text-slate-600">{u.email}</td>
                  <td className="px-4 py-2">
                    {u.rol === 'trabajador' ? (
                      <span className="text-slate-600" title="El acceso al portal se da y se quita desde la ficha del trabajador">
                        {NOMBRE_ROL.trabajador}
                      </span>
                    ) : (
                      <select
                        className="campo w-auto py-1"
                        value={u.rol}
                        aria-label={`Rol de ${u.nombre}`}
                        onChange={(e) => void cambiar(u.id, { rol: e.target.value as Rol })}
                      >
                        {ROLES_INTERNOS.map((r) => (
                          <option key={r} value={r}>
                            {NOMBRE_ROL[r]}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <button className="boton-secundario py-1" onClick={() => void cambiar(u.id, { activo: !u.activo })}>
                      {u.activo ? 'Desactivar' : 'Activar'}
                    </button>
                    {!u.activo && <span className="ml-2 text-xs text-slate-500">Sin acceso</span>}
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
