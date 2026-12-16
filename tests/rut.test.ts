import { describe, expect, it } from 'vitest';
import { calcularDv, formatearRut, limpiarRut, normalizarRut, validarRut } from '../shared/rut.ts';

describe('RUT', () => {
  it('calcula el dígito verificador con módulo 11', () => {
    expect(calcularDv('12345678')).toBe('5');
    expect(calcularDv('11111111')).toBe('1');
    expect(calcularDv('76086428')).toBe('5');
    expect(calcularDv('10000013')).toBe('K');
    expect(calcularDv('6')).toBe('K');
    expect(calcularDv('1000005')).toBe('K');
    expect(calcularDv('1000013')).toBe('0');
  });

  it('valida RUT con o sin puntos y guion, y con k minúscula', () => {
    expect(validarRut('12.345.678-5')).toBe(true);
    expect(validarRut('12345678-5')).toBe(true);
    expect(validarRut('123456785')).toBe(true);
    expect(validarRut('10.000.013-k')).toBe(true);
    expect(validarRut('10000013K')).toBe(true);
  });

  it('rechaza RUT inválidos', () => {
    expect(validarRut('12.345.678-9')).toBe(false);
    expect(validarRut('')).toBe(false);
    expect(validarRut('5')).toBe(false);
    expect(validarRut('0-0')).toBe(false);
    expect(validarRut('123456789-5')).toBe(false); // cuerpo de 9 dígitos
    expect(validarRut('abc')).toBe(false);
  });

  it('limpia, formatea y normaliza', () => {
    expect(limpiarRut(' 12.345.678-k ')).toBe('12345678K');
    expect(formatearRut('123456785')).toBe('12.345.678-5');
    expect(formatearRut('1000005-0')).toBe('1.000.005-0');
    expect(normalizarRut('12.345.678-5')).toBe('12345678-5');
  });
});
