import { useState, type FormEvent } from 'react';
import { api, ErrorApi, mensajeDeError } from '../api.ts';
import { useSesion } from '../sesion.tsx';
import { Aviso, Campo, PantallaCentrada } from '../components/ui.tsx';
import { CamposEmpresa, empresaVacia } from '../components/FormularioEmpresa.tsx';
import type { Sesion } from '../../../shared/tipos.ts';

export function FaltaConfiguracion({ faltan }: { faltan: string[] }) {
  return (
    <PantallaCentrada>
      <div className="tarjeta max-w-lg space-y-3">
        <h1 className="text-xl font-semibold">Falta configurar {faltan.join(' y ')}</h1>
        <p className="text-sm text-slate-600">
          Crea un archivo <code>.env</code> en la raíz del proyecto (usa <code>.env.example</code> como guía),
          completa esas variables y reinicia el servidor.
        </p>
      </div>
    </PantallaCentrada>
  );
}

export function SinConexion({ mensaje, reintentar }: { mensaje: string; reintentar: () => void }) {
  return (
    <PantallaCentrada>
      <div className="tarjeta max-w-md space-y-4">
        <Aviso>{mensaje}</Aviso>
        <button className="boton" onClick={reintentar}>
          Reintentar
        </button>
      </div>
    </PantallaCentrada>
  );
}

/** Primer uso: crea el primer administrador y su empresa. */
export function ConfiguracionInicial() {
  const { setSesion, recargar } = useSesion();
  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [empresa, setEmpresa] = useState(empresaVacia);
  const [error, setError] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      setSesion(await api.post<Sesion>('/auth/configuracion-inicial', { nombre, email, password, empresa }));
      await recargar();
    } catch (err) {
      setError({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-4 py-10">
      <h1 className="text-2xl font-semibold">Bienvenido a tu ERP</h1>
      <p className="mt-1 text-sm text-slate-600">
        Crea la cuenta de administración y los datos de tu primera empresa. Después podrás agregar más usuarios.
      </p>
      <form onSubmit={enviar} className="mt-6 space-y-6">
        <section className="tarjeta space-y-4">
          <h2 className="font-medium">Tu cuenta</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo etiqueta="Nombre" required value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="name" />
            <Campo etiqueta="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email"
              error={error?.campo === 'email' ? error.mensaje : undefined} />
            <Campo etiqueta="Contraseña" type="password" required minLength={8} value={password}
              onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" ayuda="Al menos 8 caracteres"
              error={error?.campo === 'password' ? error.mensaje : undefined} />
          </div>
        </section>
        <section className="tarjeta space-y-4">
          <h2 className="font-medium">Tu empresa</h2>
          <CamposEmpresa valor={empresa} onChange={setEmpresa} errorCampo={error} />
        </section>
        {error && !error.campo && <Aviso>{error.mensaje}</Aviso>}
        {error?.campo && <Aviso>Revisa el campo marcado: {error.mensaje}</Aviso>}
        <button className="boton" disabled={enviando}>
          {enviando ? 'Creando…' : 'Crear y entrar'}
        </button>
      </form>
    </div>
  );
}

export function Login() {
  const { setSesion } = useSesion();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      setSesion(await api.post<Sesion>('/auth/login', { email, password }));
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <PantallaCentrada>
      <form onSubmit={enviar} className="tarjeta w-full max-w-sm space-y-4">
        <h1 className="text-xl font-semibold">Iniciar sesión</h1>
        <Campo etiqueta="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
        <Campo etiqueta="Contraseña" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        {error && <Aviso>{error}</Aviso>}
        <button className="boton w-full" disabled={enviando}>
          {enviando ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </PantallaCentrada>
  );
}

export function ElegirEmpresa() {
  const { sesion, cambiarEmpresa, cerrarSesion } = useSesion();
  const [error, setError] = useState<string | null>(null);
  if (!sesion) return null;
  return (
    <PantallaCentrada>
      <div className="tarjeta w-full max-w-md space-y-4">
        <h1 className="text-xl font-semibold">Hola, {sesion.usuario.nombre}</h1>
        <p className="text-sm text-slate-600">Elige la empresa con la que vas a trabajar.</p>
        <ul className="space-y-2">
          {sesion.empresas.map((e) => (
            <li key={e.id}>
              <button
                className="boton-secundario w-full justify-between"
                onClick={() => cambiarEmpresa(e.id).catch((err) => setError(mensajeDeError(err)))}
              >
                <span>
                  {e.razonSocial}
                  {e.esPractica && e.alumno && <span className="text-slate-500"> · {e.alumno}</span>}
                </span>
                <span className="text-xs text-slate-500">{e.soloLectura ? 'revisión' : e.esPractica ? 'práctica' : e.rol}</span>
              </button>
            </li>
          ))}
        </ul>
        {error && <Aviso>{error}</Aviso>}
        <button className="text-sm text-slate-600 underline" onClick={() => void cerrarSesion()}>
          Cerrar sesión
        </button>
      </div>
    </PantallaCentrada>
  );
}

/** Se muestra también cuando el usuario entra con una contraseña temporal. */
export function CambiarPassword({ obligatorio = false }: { obligatorio?: boolean }) {
  const { setSesion } = useSesion();
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [repetir, setRepetir] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setListo(false);
    if (nueva !== repetir) return setError('Las contraseñas nuevas no coinciden');
    setEnviando(true);
    try {
      const sesion = await api.post<Sesion>('/auth/cambiar-password', { actual, nueva });
      setActual('');
      setNueva('');
      setRepetir('');
      setListo(true);
      setSesion(sesion);
    } catch (err) {
      setError(mensajeDeError(err));
    } finally {
      setEnviando(false);
    }
  }

  const formulario = (
    <form onSubmit={enviar} className="tarjeta w-full max-w-sm space-y-4">
      <h1 className="text-xl font-semibold">Cambiar contraseña</h1>
      {obligatorio && (
        <Aviso tipo="info">Entraste con una contraseña temporal. Elige una nueva para seguir.</Aviso>
      )}
      <Campo etiqueta="Contraseña actual" type="password" required value={actual} onChange={(e) => setActual(e.target.value)} autoComplete="current-password" />
      <Campo etiqueta="Nueva contraseña" type="password" required minLength={8} value={nueva} onChange={(e) => setNueva(e.target.value)} autoComplete="new-password" ayuda="Al menos 8 caracteres" />
      <Campo etiqueta="Repite la nueva contraseña" type="password" required value={repetir} onChange={(e) => setRepetir(e.target.value)} autoComplete="new-password" />
      {error && <Aviso>{error}</Aviso>}
      {listo && <Aviso tipo="exito">Contraseña actualizada</Aviso>}
      <button className="boton w-full" disabled={enviando}>
        {enviando ? 'Guardando…' : 'Guardar'}
      </button>
    </form>
  );
  return obligatorio ? <PantallaCentrada>{formulario}</PantallaCentrada> : formulario;
}
