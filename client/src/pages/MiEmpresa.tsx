import { useEffect, useState, type FormEvent } from 'react';
import { api, ErrorApi, mensajeDeError } from '../api.ts';
import { useSesion } from '../sesion.tsx';
import { Aviso, Cargando, Titulo } from '../components/ui.tsx';
import { CamposEmpresa, type DatosEmpresa } from '../components/FormularioEmpresa.tsx';
import { formatearRut } from '../../../shared/rut.ts';
import type { Empresa } from '../../../shared/tipos.ts';

function aFormulario(e: Empresa): DatosEmpresa {
  return {
    rut: formatearRut(e.rut),
    razonSocial: e.razonSocial,
    giro: e.giro,
    direccion: e.direccion,
    comuna: e.comuna,
    ciudad: e.ciudad,
    email: e.email ?? '',
    telefono: e.telefono ?? '',
  };
}

export function MiEmpresa() {
  const { recargar } = useSesion();
  const [datos, setDatos] = useState<DatosEmpresa | null>(null);
  const [error, setError] = useState<{ campo?: string; mensaje: string } | null>(null);
  const [guardado, setGuardado] = useState(false);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    api
      .get<Empresa>('/empresa')
      .then((e) => setDatos(aFormulario(e)))
      .catch((err) => setError({ mensaje: mensajeDeError(err) }));
  }, []);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!datos) return;
    setEnviando(true);
    setError(null);
    setGuardado(false);
    try {
      setDatos(aFormulario(await api.put<Empresa>('/empresa', datos)));
      setGuardado(true);
      await recargar();
    } catch (err) {
      setError({ campo: err instanceof ErrorApi ? err.campo : undefined, mensaje: mensajeDeError(err) });
    } finally {
      setEnviando(false);
    }
  }

  if (!datos) return error ? <Aviso>{error.mensaje}</Aviso> : <Cargando />;

  return (
    <div className="max-w-3xl">
      <Titulo descripcion="Estos datos aparecerán en tus documentos.">Mi empresa</Titulo>
      <form onSubmit={guardar} className="tarjeta space-y-4">
        <CamposEmpresa valor={datos} onChange={setDatos} errorCampo={error} />
        {error && <Aviso>{error.mensaje}</Aviso>}
        {guardado && <Aviso tipo="exito">Datos guardados</Aviso>}
        <button className="boton" disabled={enviando}>
          {enviando ? 'Guardando…' : 'Guardar cambios'}
        </button>
      </form>
    </div>
  );
}
