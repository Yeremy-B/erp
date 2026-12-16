import type { MovimientoDePago } from '../../components/Pagos.tsx';
import type { EstadoDocumentoVenta, TipoDocumentoVenta } from '../../../../shared/ventas.ts';
import type { Rol } from '../../../../shared/roles.ts';
import type { AmbienteDte, EstadoDte, ProveedorDte, TipoDte } from '../../../../shared/dte.ts';

export interface DocumentoResumen {
  id: number;
  tipo: TipoDocumentoVenta;
  folio: number;
  estado: EstadoDocumentoVenta;
  fecha: string;
  fechaVencimiento: string | null;
  terceroId: number | null;
  clienteRut: string | null;
  clienteRazonSocial: string | null;
  neto: number;
  exento: number;
  iva: number;
  total: number;
  referenciaId: number | null;
  /** Folio y estado de la emisión electrónica, si se hizo. */
  folioDte?: number | null;
  estadoDte?: EstadoDte | null;
}

export interface EmisionDte {
  proveedor: ProveedorDte;
  ambiente: AmbienteDte;
  tipoDte: TipoDte;
  folioDte: number | null;
  estado: EstadoDte;
  trackId: string | null;
  mensaje: string | null;
  tieneXml: boolean;
  tienePdf: boolean;
  actualizadoEn: string;
}

export interface LineaGuardada {
  id: number;
  orden: number;
  productoId: number | null;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  unidad: string;
  precioUnitario: number;
  descuento: number;
  exento: boolean;
  monto: number;
}

interface Vinculado {
  id: number;
  tipo: TipoDocumentoVenta;
  folio: number;
  fecha: string;
  total: number;
  estado?: EstadoDocumentoVenta;
}

export interface DocumentoCompleto extends DocumentoResumen {
  nombreTipo: string;
  clienteGiro: string | null;
  clienteDireccion: string | null;
  clienteComuna: string | null;
  clienteCiudad: string | null;
  motivo: string | null;
  observaciones: string | null;
  creadoEn: string;
  anuladoEn: string | null;
  lineas: LineaGuardada[];
  referencia: Vinculado | null;
  derivados: Vinculado[];
  saldo: number;
  bodega: { id: number; codigo: string; nombre: string } | null;
  cobros: MovimientoDePago[];
  totalCobrado: number;
  /** Lo que falta cobrar de una factura; negativo si el cliente tiene saldo a favor. */
  porCobrar: number;
  dte: EmisionDte | null;
}

/** Quién puede emitir cada documento. Contabilidad solo emite notas de crédito. */
export function puedeEmitir(rol: Rol | undefined, tipo: TipoDocumentoVenta): boolean {
  if (rol === 'administrador' || rol === 'ventas') return true;
  return rol === 'contabilidad' && tipo === 'nota_credito';
}
