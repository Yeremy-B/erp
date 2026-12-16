import type { EstadoDocumentoCompra, MedioPago, TipoDocumentoCompra } from '../../../../shared/compras.ts';
import type { Rol } from '../../../../shared/roles.ts';
import type { LineaGuardada } from '../ventas/tipos.ts';

export interface CompraResumen {
  id: number;
  tipo: TipoDocumentoCompra;
  folio: number;
  estado: EstadoDocumentoCompra;
  fecha: string;
  fechaVencimiento: string | null;
  terceroId: number;
  proveedorRut: string;
  proveedorRazonSocial: string;
  neto: number;
  exento: number;
  iva: number;
  total: number;
  referenciaId: number | null;
  /** Por pagar. Negativo si hay saldo a favor. */
  saldo: number;
}

interface Vinculado {
  id: number;
  tipo: TipoDocumentoCompra;
  folio: number;
  fecha: string;
  total: number;
  estado: EstadoDocumentoCompra;
}

export interface PagoCompra {
  id: number;
  fecha: string;
  monto: number;
  medio: MedioPago;
  referencia: string | null;
  nota: string | null;
  registradoPor: string | null;
}

export interface CompraCompleta extends Omit<CompraResumen, 'saldo'> {
  nombreTipo: string;
  motivo: string | null;
  observaciones: string | null;
  motivoAnulacion: string | null;
  creadoEn: string;
  anuladoEn: string | null;
  lineas: LineaGuardada[];
  bodega: { id: number; codigo: string; nombre: string } | null;
  referencia: Vinculado | null;
  notasCredito: Vinculado[];
  pagos: PagoCompra[];
  totalNotasCredito: number;
  totalPagado: number;
  saldo: number;
}

/** Registran, anulan y pagan compras administración y contabilidad. */
export function puedeRegistrarCompras(rol: Rol | undefined): boolean {
  return rol === 'administrador' || rol === 'contabilidad';
}
