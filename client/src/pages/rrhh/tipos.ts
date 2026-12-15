import type {
  Afp,
  EstadoContrato,
  EstadoTrabajador,
  EstadoVacacion,
  Gratificacion,
  SistemaSalud,
  TipoContrato,
  TipoCuentaBanco,
} from '../../../../shared/rrhh.ts';

export interface TrabajadorEnLista {
  id: number;
  rut: string;
  nombres: string;
  apellidoPaterno: string;
  apellidoMaterno: string | null;
  cargo: string | null;
  area: string | null;
  fechaIngreso: string;
  estado: EstadoTrabajador;
  fechaTermino: string | null;
  email: string | null;
  tieneAcceso: boolean;
}

export interface Saldo {
  al: string;
  devengados: number;
  ajuste: number;
  tomados: number;
  pendientes: number;
  saldo: number;
}

export interface Ficha {
  id: number;
  rut: string;
  nombres: string;
  apellidoPaterno: string;
  apellidoMaterno: string | null;
  fechaNacimiento: string | null;
  sexo: 'F' | 'M' | null;
  nacionalidad: string;
  estadoCivil: string | null;
  direccion: string | null;
  comuna: string | null;
  ciudad: string | null;
  telefono: string | null;
  email: string | null;
  cargo: string | null;
  area: string | null;
  fechaIngreso: string;
  afp: Afp | null;
  salud: SistemaSalud;
  isapre: string | null;
  banco: string | null;
  tipoCuentaBanco: TipoCuentaBanco | null;
  numeroCuentaBanco: string | null;
  contactoEmergencia: string | null;
  telefonoEmergencia: string | null;
  cargasFamiliares: number;
  planIsapreUf: number | null;
  vacacionesAjuste: number;
  vacacionesAjusteNota: string | null;
  estado: EstadoTrabajador;
  fechaTermino: string | null;
  motivoTermino: string | null;
  usuarioId: number | null;
  acceso: { email: string; rol: string | null; activo: boolean | null } | null;
  vacaciones: Saldo;
}

export interface Contrato {
  id: number;
  tipo: TipoContrato;
  estado: EstadoContrato;
  fechaInicio: string;
  fechaTermino: string | null;
  cargo: string;
  funciones: string;
  lugarTrabajo: string;
  jornadaHoras: number;
  distribucionJornada: string;
  sueldoBase: number;
  gratificacion: Gratificacion;
  colacion: number;
  movilizacion: number;
  otrasClausulas: string | null;
  documentoFirmadoId: number | null;
  avisos: string[];
}

export interface DocumentoTrabajador {
  id: number;
  nombre: string;
  tamano: number;
  categoria: string;
  descripcion: string | null;
  subidoEn: string;
  subidoPor: string | null;
  visibleTrabajador: boolean;
}

export interface Vacacion {
  id: number;
  desde: string;
  hasta: string;
  dias: number;
  estado: EstadoVacacion;
  comentario: string | null;
  motivoResolucion: string | null;
  solicitadaEn: string;
}
