import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ErrorApi } from './api.ts';
import type { EstadoSistema, Sesion } from '../../shared/tipos.ts';

interface ContextoSesion {
  estado: EstadoSistema | null;
  sesion: Sesion | null;
  cargando: boolean;
  errorConexion: string | null;
  setSesion: (s: Sesion | null) => void;
  recargar: () => Promise<void>;
  cerrarSesion: () => Promise<void>;
  cambiarEmpresa: (empresaId: number) => Promise<void>;
}

const Contexto = createContext<ContextoSesion | null>(null);

export function ProveedorSesion({ children }: { children: ReactNode }) {
  const [estado, setEstado] = useState<EstadoSistema | null>(null);
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [cargando, setCargando] = useState(true);
  const [errorConexion, setErrorConexion] = useState<string | null>(null);

  const recargar = useCallback(async () => {
    setCargando(true);
    setErrorConexion(null);
    try {
      const est = await api.get<EstadoSistema>('/estado');
      setEstado(est);
      if (est.configurado && !est.necesitaConfiguracionInicial) {
        try {
          setSesion(await api.get<Sesion>('/auth/sesion'));
        } catch (error) {
          if (error instanceof ErrorApi && error.estado === 401) setSesion(null);
          else throw error;
        }
      } else {
        setSesion(null);
      }
    } catch {
      setErrorConexion('No se pudo conectar con el servidor. Revisa que esté corriendo.');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    void recargar();
  }, [recargar]);

  const cerrarSesion = useCallback(async () => {
    await api.post('/auth/logout');
    setSesion(null);
  }, []);

  const cambiarEmpresa = useCallback(async (empresaId: number) => {
    setSesion(await api.post<Sesion>('/auth/empresa', { empresaId }));
  }, []);

  return (
    <Contexto.Provider
      value={{ estado, sesion, cargando, errorConexion, setSesion, recargar, cerrarSesion, cambiarEmpresa }}
    >
      {children}
    </Contexto.Provider>
  );
}

export function useSesion(): ContextoSesion {
  const valor = useContext(Contexto);
  if (!valor) throw new Error('useSesion debe usarse dentro de ProveedorSesion');
  return valor;
}
