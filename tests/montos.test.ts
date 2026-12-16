import { describe, expect, it } from 'vitest';
import { calcularIva, calcularTotal, desglosarTotal, IVA_TASA } from '../shared/montos.ts';
import { formatearFecha, formatearPesos } from '../shared/formato.ts';

describe('montos e IVA', () => {
  it('usa la tasa del 19 %', () => {
    expect(IVA_TASA).toBe(0.19);
  });

  it('calcula IVA y total redondeando al peso', () => {
    expect(calcularIva(1000)).toBe(190);
    expect(calcularTotal(1000)).toBe(1190);
    expect(calcularIva(50)).toBe(10); // 9,5 se redondea hacia arriba
    expect(calcularIva(49)).toBe(9); // 9,31
    expect(calcularIva(0)).toBe(0);
    expect(calcularIva(-50)).toBe(-10); // notas de crédito
    expect(calcularIva(123456789)).toBe(23456790);
  });

  it('no acepta montos con decimales', () => {
    expect(() => calcularIva(10.5)).toThrow();
    expect(() => calcularIva(Number.NaN)).toThrow();
  });

  it('desglosa un total con IVA incluido sin perder pesos', () => {
    expect(desglosarTotal(1190)).toEqual({ neto: 1000, iva: 190 });
    for (const total of [1, 99, 1000, 4990, 12345, 999999]) {
      const { neto, iva } = desglosarTotal(total);
      expect(neto + iva).toBe(total);
    }
  });
});

describe('formatos chilenos', () => {
  it('formatea pesos', () => {
    expect(formatearPesos(1234567)).toBe('$1.234.567');
    expect(formatearPesos(0)).toBe('$0');
  });

  it('formatea fechas en hora de Chile', () => {
    // 2 de enero 02:00 UTC es todavía 1 de enero en Santiago (UTC-3 en verano)
    expect(formatearFecha(new Date('2026-01-02T02:00:00Z'))).toBe('01-01-2026');
    expect(formatearFecha('2026-07-15T12:00:00Z')).toBe('15-07-2026');
  });
});
