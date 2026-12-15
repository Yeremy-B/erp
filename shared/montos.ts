/**
 * Montos en pesos chilenos. Los pesos se guardan como enteros (los DTE no usan
 * decimales) y este es el ÚNICO lugar del sistema donde se calcula el IVA.
 */

/** Tasa del IVA en Chile: 19 %. */
export const IVA_TASA = 0.19;
const IVA_PORCENTAJE = 19;

function exigirEntero(valor: number, nombre: string): void {
  if (!Number.isSafeInteger(valor)) {
    throw new Error(`${nombre} debe ser un número entero de pesos`);
  }
}

/** Redondea al peso más cercano; los medios pesos se alejan de cero. */
export function redondearPeso(valor: number): number {
  return Math.sign(valor) * Math.round(Math.abs(valor));
}

/** IVA de un monto neto, redondeado al peso. calcularIva(1000) → 190. */
export function calcularIva(neto: number): number {
  exigirEntero(neto, 'El neto');
  // Se multiplica por 19 y se divide por 100 para no arrastrar errores de 0,19 en binario.
  return redondearPeso((neto * IVA_PORCENTAJE) / 100);
}

/** Total con IVA de un monto neto. calcularTotal(1000) → 1190. */
export function calcularTotal(neto: number): number {
  return neto + calcularIva(neto);
}

/**
 * Separa un total con IVA incluido en neto e IVA, como en una boleta.
 * El IVA es lo que falta para llegar al total, así neto + iva siempre da el total.
 */
export function desglosarTotal(total: number): { neto: number; iva: number } {
  exigirEntero(total, 'El total');
  const neto = redondearPeso((total * 100) / (100 + IVA_PORCENTAJE));
  return { neto, iva: total - neto };
}
