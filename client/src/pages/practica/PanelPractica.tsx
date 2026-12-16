import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, mensajeDeError } from '../../api.ts';
import { useSesion } from '../../sesion.tsx';
import { Aviso, Campo, Cargando, Insignia, Titulo } from '../../components/ui.tsx';
import { Revisiones, TablaAvance, fechaCorta } from './Avance.tsx';
import type { EmpresaPracticaResumen } from '../../../../shared/tipos.ts';

interface AlumnoCreado {
  nombre: string;
  email: string;
  passwordTemporal: string | null;
  empresaId: number | null;
  aviso: string | null;
}

interface Profesor {
  id: number;
  nombre: string;
  email: string;
}

/**
 * Panel del modo práctica, para quien administra el sistema y para los profesores:
 * la empresa de cada alumno, su avance en el caso, las revisiones y el alta de alumnos.
 */
export function PanelPractica() {
  const { sesion, cambiarEmpresa } = useSesion();
  const navigate = useNavigate();
  const [lista, setLista] = useState<EmpresaPracticaResumen[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [abierta, setAbierta] = useState<number | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const gestor = sesion?.practica.gestor ?? false;

  const cargar = useCallback(() => {
    api
      .get<EmpresaPracticaResumen[]>('/practica/empresas')
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);
  useEffect(cargar, [cargar]);

  async function entrar(id: number) {
    setError(null);
    try {
      await cambiarEmpresa(id);
      navigate('/');
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function reiniciar(e: EmpresaPracticaResumen) {
    if (!confirm(`¿Reiniciar la empresa de ${e.alumno}? Se borra todo lo que registró y vuelve a los datos de ejemplo. Las revisiones se conservan.`)) return;
    setError(null);
    setAviso(null);
    try {
      await api.post(`/practica/empresas/${e.id}/reiniciar`);
      setAviso(`La empresa de ${e.alumno} volvió a los datos de ejemplo.`);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  async function borrar(e: EmpresaPracticaResumen) {
    if (!confirm(`¿Borrar la empresa de práctica de ${e.alumno}? No se puede deshacer. Su usuario sigue existiendo.`)) return;
    setError(null);
    setAviso(null);
    try {
      await api.delete(`/practica/empresas/${e.id}`);
      setAviso(`Se borró la empresa de práctica de ${e.alumno}.`);
      if (abierta === e.id) setAbierta(null);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  if (!sesion) return null;

  return (
    <div className="max-w-6xl space-y-6">
      <Titulo
        descripcion={
          gestor
            ? 'Cada alumno tiene su propia empresa ficticia con los mismos datos de ejemplo. Aquí ves su avance en el caso de noviembre, dejas notas y das de alta alumnos y profesores.'
            : 'Cada alumno tiene su propia empresa ficticia. Aquí ves su avance en el caso de noviembre y le dejas nota y comentarios. Puedes entrar a mirar sus datos, sin cambiarlos.'
        }
      >
        Modo práctica
      </Titulo>

      {error && <Aviso>{error}</Aviso>}
      {aviso && <Aviso tipo="exito">{aviso}</Aviso>}

      <section className="space-y-3">
        <h2 className="font-medium">Alumnos</h2>
        {!lista ? (
          <Cargando />
        ) : lista.length === 0 ? (
          <Aviso tipo="info">
            {gestor ? 'Todavía no hay alumnos. Agrégalos más abajo.' : 'Todavía no hay alumnos. Quien administra el sistema los agrega.'}
          </Aviso>
        ) : (
          <div className="tarjeta overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2 font-medium">Alumno</th>
                  <th className="px-4 py-2 font-medium">Empresa</th>
                  <th className="px-4 py-2 font-medium">Registró</th>
                  <th className="px-4 py-2 font-medium">Última revisión</th>
                  <th className="px-4 py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {lista.map((e) => (
                  <Fragment key={e.id}>
                    <tr className="border-b border-slate-100">
                      <td className="px-4 py-2">
                        <div>{e.alumno}</div>
                        {e.email && <div className="text-xs text-slate-500">{e.email}</div>}
                      </td>
                      <td className="px-4 py-2">
                        <div>{e.razonSocial}</div>
                        <div className="text-xs text-slate-500">RUT {e.rut}</div>
                      </td>
                      <td className="px-4 py-2 text-slate-600">
                        {e.ventas} ventas · {e.compras} compras · {e.asientos} asientos
                      </td>
                      <td className="px-4 py-2">
                        {e.ultimaRevision ? (
                          <span className="text-slate-600">
                            {fechaCorta(e.ultimaRevision.fecha)}
                            {e.ultimaRevision.nota !== null && (
                              <Insignia tono="azul">Nota {e.ultimaRevision.nota.toFixed(1).replace('.', ',')}</Insignia>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400">Sin revisar</span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap justify-end gap-2">
                          <button className="boton-secundario py-1" onClick={() => setAbierta(abierta === e.id ? null : e.id)}>
                            {abierta === e.id ? 'Cerrar' : 'Revisar'}
                          </button>
                          <button className="boton-secundario py-1" onClick={() => void entrar(e.id)}>
                            Entrar a mirar
                          </button>
                          {gestor && (
                            <>
                              <button className="boton-secundario py-1" onClick={() => void reiniciar(e)}>
                                Reiniciar
                              </button>
                              <button className="boton-secundario py-1 text-red-700" onClick={() => void borrar(e)}>
                                Borrar
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                    {abierta === e.id && (
                      <tr className="border-b border-slate-200 bg-slate-50/50">
                        <td colSpan={5} className="space-y-5 px-4 py-4">
                          <div className="space-y-2">
                            <h3 className="text-sm font-semibold">Avance en el caso de noviembre</h3>
                            <TablaAvance empresaId={e.id} conEsperado />
                          </div>
                          <div className="space-y-2">
                            <h3 className="text-sm font-semibold">Revisiones</h3>
                            <Revisiones empresaId={e.id} puedeRevisar={sesion.practica.revisa} alGuardar={cargar} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {gestor && <AltaAlumnos alCrear={cargar} />}
      {gestor && <Profesores />}
    </div>
  );
}

function AltaAlumnos({ alCrear }: { alCrear: () => void }) {
  const [texto, setTexto] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [creados, setCreados] = useState<AlumnoCreado[] | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function crear(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCreados(null);
    const alumnos: { nombre: string; email: string }[] = [];
    const lineas = texto
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    for (const [i, linea] of lineas.entries()) {
      const partes = linea.split(/[,;\t]/).map((p) => p.trim());
      const email = partes.find((p) => p.includes('@'));
      const nombre = partes.filter((p) => p !== email).join(' ').trim();
      if (!email || !nombre) {
        setError(`La línea ${i + 1} no tiene nombre y email: "${linea}"`);
        return;
      }
      alumnos.push({ nombre, email: email.toLowerCase() });
    }
    if (alumnos.length === 0) {
      setError('Escribe al menos un alumno.');
      return;
    }
    setEnviando(true);
    try {
      setCreados(await api.post<AlumnoCreado[]>('/practica/alumnos', { alumnos }));
      setTexto('');
      alCrear();
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={crear} className="tarjeta space-y-4">
      <div>
        <h2 className="font-medium">Agregar alumnos</h2>
        <p className="text-sm text-slate-600">
          Uno por línea: nombre y email, separados por coma. A cada uno se le crea su empresa de práctica con los datos de
          ejemplo y queda como su administrador.
        </p>
      </div>
      <textarea
        className="campo min-h-32 font-mono"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        placeholder={'Camila Soto, camila.soto@colegio.example\nDiego Paredes, diego.paredes@colegio.example'}
        aria-label="Alumnos, uno por línea"
      />
      <button className="boton" disabled={enviando}>
        {enviando ? 'Creando empresas…' : 'Agregar alumnos'}
      </button>
      {error && <Aviso>{error}</Aviso>}
      {creados && (
        <div className="space-y-2">
          <Aviso tipo="exito">
            Listo. Entrega a cada alumno su contraseña temporal: no se vuelve a mostrar y deberá cambiarla al entrar.
          </Aviso>
          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">Alumno</th>
                  <th className="px-3 py-2 font-medium">Email</th>
                  <th className="px-3 py-2 font-medium">Contraseña temporal</th>
                </tr>
              </thead>
              <tbody>
                {creados.map((c) => (
                  <tr key={c.email} className="border-b border-slate-100 last:border-0">
                    <td className="px-3 py-1.5">{c.nombre}</td>
                    <td className="px-3 py-1.5 text-slate-600">{c.email}</td>
                    <td className="px-3 py-1.5">
                      {c.passwordTemporal ? (
                        <code className="font-mono font-semibold select-all">{c.passwordTemporal}</code>
                      ) : (
                        <span className="text-slate-500">{c.aviso}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </form>
  );
}

function Profesores() {
  const [lista, setLista] = useState<Profesor[] | null>(null);
  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [creado, setCreado] = useState<{ email: string; password: string | null } | null>(null);
  const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(() => {
    api
      .get<Profesor[]>('/practica/profesores')
      .then(setLista)
      .catch((err) => setError(mensajeDeError(err)));
  }, []);
  useEffect(cargar, [cargar]);

  async function agregar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    setCreado(null);
    try {
      const res = await api.post<{ passwordTemporal: string | null }>('/practica/profesores', { nombre, email });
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

  async function quitar(p: Profesor) {
    if (!confirm(`¿Quitarle a ${p.nombre} el permiso de profesor?`)) return;
    setError(null);
    try {
      await api.delete(`/practica/profesores/${p.id}`);
      cargar();
    } catch (err) {
      setError(mensajeDeError(err));
    }
  }

  return (
    <section className="tarjeta space-y-4">
      <div>
        <h2 className="font-medium">Profesores</h2>
        <p className="text-sm text-slate-600">
          Un profesor ve la empresa de cada alumno, su avance y le deja nota y comentarios. No puede cambiar los datos de los
          alumnos.
        </p>
      </div>
      {!lista ? (
        <Cargando />
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-500">Todavía no hay profesores.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
          {lista.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span>{p.nombre}</span>
              <span className="text-slate-500">{p.email}</span>
              <button className="boton-secundario ml-auto py-1" onClick={() => void quitar(p)}>
                Quitar
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={agregar} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <Campo etiqueta="Nombre" required value={nombre} onChange={(e) => setNombre(e.target.value)} />
        <Campo etiqueta="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="boton" disabled={enviando}>
          {enviando ? 'Agregando…' : 'Agregar profesor'}
        </button>
      </form>
      {error && <Aviso>{error}</Aviso>}
      {creado &&
        (creado.password ? (
          <Aviso tipo="exito">
            Profesor agregado. Entrégale a {creado.email} esta contraseña temporal; no se volverá a mostrar y deberá cambiarla
            al entrar: <code className="font-mono font-semibold select-all">{creado.password}</code>
          </Aviso>
        ) : (
          <Aviso tipo="exito">{creado.email} ya tenía cuenta; ahora también es profesor y entra con su contraseña de siempre.</Aviso>
        ))}
    </section>
  );
}
