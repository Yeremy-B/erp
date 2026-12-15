import { describe, expect, it } from 'vitest';
import { limpiarNombreArchivo, tipoDeArchivo } from '../server/services/documentos.ts';

describe('documentos', () => {
  it('acepta un PDF real y rechaza uno falso', () => {
    expect(tipoDeArchivo('contrato.pdf', Buffer.from('%PDF-1.7 ...'))).toBe('application/pdf');
    expect(tipoDeArchivo('contrato.pdf', Buffer.from('<script>alert(1)</script>'))).toBeNull();
  });

  it('rechaza extensiones no permitidas', () => {
    expect(tipoDeArchivo('virus.exe', Buffer.from('MZ'))).toBeNull();
    expect(tipoDeArchivo('pagina.html', Buffer.from('<html>'))).toBeNull();
    expect(tipoDeArchivo('sin-extension', Buffer.from('%PDF'))).toBeNull();
  });

  it('acepta docx y xlsx (archivos ZIP) y texto plano', () => {
    expect(tipoDeArchivo('a.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]))).not.toBeNull();
    expect(tipoDeArchivo('a.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]))).not.toBeNull();
    expect(tipoDeArchivo('a.csv', Buffer.from('rut;nombre\n'))).toBe('text/csv');
    expect(tipoDeArchivo('a.csv', Buffer.from([0x00, 0x01]))).toBeNull();
  });

  it('limpia nombres de archivo', () => {
    expect(limpiarNombreArchivo('../../etc/passwd')).toBe('passwd');
    expect(limpiarNombreArchivo('C:\\docs\\liquidación "marzo".pdf')).toBe('liquidación marzo.pdf');
    expect(limpiarNombreArchivo('')).toBe('archivo');
  });
});
