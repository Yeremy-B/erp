/**
 * Utilidades para el RUT chileno. Se usan igual en el navegador y en el servidor.
 *
 * El dígito verificador se calcula con módulo 11: se multiplican los dígitos del
 * cuerpo, de derecha a izquierda, por la serie 2, 3, 4, 5, 6, 7, 2, 3... y se
 * resta a 11 el resto de dividir la suma por 11. Si da 11 es "0"; si da 10 es "K".
 */

/** Quita puntos, guion y espacios, y deja la K en mayúscula. "12.345.678-5" → "123456785". */
export function limpiarRut(rut: string): string {
  return rut.replace(/[^0-9kK]/g, '').toUpperCase();
}

/** Calcula el dígito verificador de un cuerpo de RUT (solo números). */
export function calcularDv(cuerpo: string): string {
  let suma = 0;
  let multiplicador = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * multiplicador;
    multiplicador = multiplicador === 7 ? 2 : multiplicador + 1;
  }
  const resultado = 11 - (suma % 11);
  if (resultado === 11) return '0';
  if (resultado === 10) return 'K';
  return String(resultado);
}

/** true si el RUT tiene formato válido y su dígito verificador cuadra. */
export function validarRut(rut: string): boolean {
  const limpio = limpiarRut(rut);
  if (limpio.length < 2) return false;
  const cuerpo = limpio.slice(0, -1);
  const dv = limpio.slice(-1);
  if (!/^\d{1,8}$/.test(cuerpo)) return false;
  if (Number(cuerpo) === 0) return false;
  return calcularDv(cuerpo) === dv;
}

/** Da formato con puntos y guion: "123456785" → "12.345.678-5". No valida. */
export function formatearRut(rut: string): string {
  const limpio = limpiarRut(rut);
  if (limpio.length < 2) return limpio;
  const cuerpo = limpio.slice(0, -1).replace(/^0+(?=\d)/, '');
  const dv = limpio.slice(-1);
  const conPuntos = cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${conPuntos}-${dv}`;
}

/** Forma en que se guarda en la base: sin puntos, con guion. "12.345.678-5" → "12345678-5". */
export function normalizarRut(rut: string): string {
  const limpio = limpiarRut(rut);
  if (limpio.length < 2) return limpio;
  return `${limpio.slice(0, -1).replace(/^0+(?=\d)/, '')}-${limpio.slice(-1)}`;
}
