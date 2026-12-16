import { useEffect, useState } from 'react';
import { api } from '../../api.ts';
import type { ColumnasBalance, EstadoAsiento, FilaBalance, OrigenAsiento, TipoCentralizacion, TipoCuenta } from '../../../../shared/contabilidad.ts';
import { compararCodigos } from '../../../../shared/contabilidad.ts';

export interface Cuenta {
  id: number;
  codigo: string;
  nombre: string;
  tipo: TipoCuenta;
  imputable: boolean;
  activa: boolean;
}

export interface AsientoResumen {
  id: number;
  anio: number;
  numero: number;
  fecha: string;
  glosa: string;
  origen: OrigenAsiento;
  estado: EstadoAsiento;
  total: number;
}

export interface AsientoCompleto extends Omit<AsientoResumen, 'total'> {
  centralizacion: string | null;
  creadoEn: string;
  editadoEn: string | null;
  anuladoEn: string | null;
  motivoAnulacion: string | null;
  creadoPor: string | null;
  debe: number;
  haber: number;
  lineas: { id: number; cuentaId: number; codigo: string; cuenta: string; debe: number; haber: number; detalle: string | null }[];
}

export interface Mayor {
  cuenta: { id: number; codigo: string; nombre: string; tipo: TipoCuenta };
  desde: string;
  hasta: string;
  saldoAnterior: number;
  movimientos: { asientoId: number; numero: number; fecha: string; glosa: string; detalle: string | null; debe: number; haber: number; saldo: number }[];
  debe: number;
  haber: number;
  saldoFinal: number;
}

export interface BalanceRespuesta {
  desde: string;
  hasta: string;
  filas: FilaBalance[];
  subtotales: ColumnasBalance;
  resultado: number;
  totales: ColumnasBalance;
}

export interface EstadoCentralizacion {
  anio: number;
  completa: boolean;
  meses: {
    periodo: string;
    tipos: Record<TipoCentralizacion, { asientoId: number | null; numero: number | null; total: number; totalActual: number | null; desactualizado: boolean }>;
  }[];
}

/** Plan de cuentas de la empresa, ordenado por código. */
export function useCuentas() {
  const [cuentas, setCuentas] = useState<Cuenta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .get<Cuenta[]>('/cuentas')
      .then((lista) => setCuentas([...lista].sort((a, b) => compararCodigos(a.codigo, b.codigo))))
      .catch((e: Error) => setError(e.message));
  }, []);
  return { cuentas, error };
}

/** Primer y último día del año de una fecha "aaaa-mm-dd". */
export function anioCompleto(hoy: string) {
  return { desde: `${hoy.slice(0, 4)}-01-01`, hasta: `${hoy.slice(0, 4)}-12-31` };
}
