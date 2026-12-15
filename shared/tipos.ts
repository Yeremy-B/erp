import type { Rol } from './roles.ts';

/** Lo que el servidor responde en /api/estado. */
export interface EstadoSistema {
  configurado: boolean;
  faltan: string[];
  necesitaConfiguracionInicial: boolean;
}

export interface EmpresaDeUsuario {
  id: number;
  rut: string;
  razonSocial: string;
  rol: Rol;
  /** Tiene una ficha de trabajador enlazada en esta empresa (entra al portal del trabajador). */
  esTrabajador: boolean;
}

/** Sesión del usuario conectado. */
export interface Sesion {
  usuario: {
    id: number;
    nombre: string;
    email: string;
    debeCambiarPassword: boolean;
  };
  empresas: EmpresaDeUsuario[];
  empresaActiva: EmpresaDeUsuario | null;
}

export interface Empresa {
  id: number;
  rut: string;
  razonSocial: string;
  giro: string;
  direccion: string;
  comuna: string;
  ciudad: string;
  email: string | null;
  telefono: string | null;
}

export interface UsuarioDeEmpresa {
  id: number;
  nombre: string;
  email: string;
  rol: Rol;
  activo: boolean;
}
