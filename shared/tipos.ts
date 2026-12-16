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
  /** Empresa de práctica de un alumno: datos ficticios y documentos sin validez. */
  esPractica: boolean;
  /** Alumno dueño de la empresa de práctica. */
  alumno?: string | null;
  /** El usuario entra solo a mirar, como profesor que revisa. */
  soloLectura?: boolean;
}

/** Qué puede hacer el usuario en el modo práctica. */
export interface PermisosPractica {
  /** Administra el modo práctica: crea alumnos y profesores. */
  gestor: boolean;
  /** Es profesor. */
  profesor: boolean;
  /** Puede entrar a revisar las empresas de práctica. */
  revisa: boolean;
}

export interface RevisionPractica {
  id?: number;
  nota: number | null;
  comentario: string;
  fecha: string;
  profesor?: string | null;
}

export interface EmpresaPracticaResumen {
  id: number;
  rut: string;
  razonSocial: string;
  alumnoId: number | null;
  alumno: string;
  email: string | null;
  creadaEn: string;
  ventas: number;
  compras: number;
  /** Asientos que registró el alumno (sin contar la apertura). */
  asientos: number;
  ultimaRevision: RevisionPractica | null;
}

export interface PuntoRevision {
  grupo: string;
  punto: string;
  esperado: string;
  registrado: string;
  ok: boolean;
}

export interface AvancePractica {
  periodo: string;
  correctos: number;
  total: number;
  puntos: PuntoRevision[];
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
  practica: PermisosPractica;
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
