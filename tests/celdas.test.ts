import { describe, expect, it } from 'vitest';
import { parsearEntero, parsearMonto, parsearSiNo, simplificar, textoDeCelda, ubicarColumnas } from '../shared/celdas.ts';
import { compararCodigos, nivelDeCodigo, parsearTipoCuenta, PLAN_BASE } from '../shared/contabilidad.ts';
import { parsearTipoProducto } from '../shared/maestros.ts';

describe('lectura de celdas de Excel', () => {
  it('lee montos en pesos enteros', () => {
    expect(parsearMonto(3990)).toBe(3990);
    expect(parsearMonto('$ 1.234.567')).toBe(1234567);
    expect(parsearMonto('150000')).toBe(150000);
    expect(parsearMonto('')).toBe(0);
    expect(parsearMonto(null)).toBe(0);
    expect(parsearMonto(10.5)).toBeNull();
    expect(parsearMonto('1.5')).toBeNull();
    expect(parsearMonto('1,5')).toBeNull();
    expect(parsearMonto(-1)).toBeNull();
    expect(parsearMonto('12.34')).toBeNull();
  });

  it('lee Sí/No y enteros', () => {
    expect(parsearSiNo('Sí', false)).toBe(true);
    expect(parsearSiNo('NO', true)).toBe(false);
    expect(parsearSiNo('', true)).toBe(true);
    expect(parsearSiNo('quizás', true)).toBeNull();
    expect(parsearEntero('30')).toBe(30);
    expect(parsearEntero(2.5)).toBeNull();
  });

  it('compara encabezados sin tildes ni mayúsculas', () => {
    expect(simplificar('  Código ')).toBe('codigo');
    expect(textoDeCelda(1101)).toBe('1101');
    const { columnas, faltan } = ubicarColumnas(['Cód.', 'Descripción', 'TIPO'], {
      codigo: ['codigo', 'cod.'],
      nombre: ['nombre', 'descripcion'],
      tipo: ['tipo'],
      activa: ['activa'],
    });
    expect(columnas).toEqual({ codigo: 0, nombre: 1, tipo: 2, activa: -1 });
    expect(faltan).toEqual(['activa']);
  });
});

describe('plan de cuentas', () => {
  it('reconoce los tipos como los escribe un contador', () => {
    expect(parsearTipoCuenta('Pérdida')).toBe('perdida');
    expect(parsearTipoCuenta('GASTOS')).toBe('perdida');
    expect(parsearTipoCuenta('Ingresos')).toBe('ganancia');
    expect(parsearTipoCuenta('Patrimonio')).toBe('patrimonio');
    expect(parsearTipoCuenta('Orden')).toBeNull();
    expect(parsearTipoProducto('Servicios')).toBe('servicio');
    expect(parsearTipoProducto('')).toBe('producto');
  });

  it('ordena códigos como números y calcula su nivel', () => {
    expect(['1.1.10', '1.1.2', '1.2', '1'].sort(compararCodigos)).toEqual(['1', '1.1.2', '1.1.10', '1.2']);
    expect(nivelDeCodigo('1.1.01')).toBe(3);
  });

  it('el plan base no repite códigos y solo las cuentas de detalle son imputables', () => {
    const codigos = PLAN_BASE.map((c) => c.codigo);
    expect(new Set(codigos).size).toBe(codigos.length);
    expect(PLAN_BASE.find((c) => c.codigo === '1')?.imputable).toBe(false);
    expect(PLAN_BASE.find((c) => c.codigo === '2.1.02')).toMatchObject({ nombre: 'IVA débito fiscal', tipo: 'pasivo', imputable: true });
  });
});
