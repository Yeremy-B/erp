import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { contratos, liquidaciones, parametrosRemuneracion } from '../db/schema.ts';
import { AZUL, fechaLarga, firmas, GRIS, nuevoPdf, ROJO, type Contrato, type Empresa, type Trabajador } from './rrhh.ts';
import { formatearRut } from '../../shared/rut.ts';
import { formatearDia, formatearPesos } from '../../shared/formato.ts';
import { limitesPeriodo, nombrePeriodo } from '../../shared/contabilidad.ts';
import { NOMBRE_TIPO_CONTRATO, nombreCompleto } from '../../shared/rrhh.ts';
import {
  calcularLiquidacion,
  REFERENCIA,
  type Calculo,
  type DatosLiquidacion,
  type Linea,
  type Parametros,
} from '../../shared/remuneraciones.ts';

export type Liquidacion = typeof liquidaciones.$inferSelect;
type Lector = Pick<Db, 'select'>;

/**
 * Parámetros de un mes: los guardados, o si no hay, los del último mes guardado antes (o
 * después) de ese, o los de referencia. Solo los guardados sirven para emitir.
 */
export async function parametrosDelPeriodo(
  db: Lector,
  empresaId: number,
  periodo: string,
): Promise<{ guardados: boolean; valores: Parametros; origen: string }> {
  const filas = await db
    .select({ periodo: parametrosRemuneracion.periodo, valores: parametrosRemuneracion.valores })
    .from(parametrosRemuneracion)
    .where(eq(parametrosRemuneracion.empresaId, empresaId))
    .orderBy(desc(parametrosRemuneracion.periodo));
  const propios = filas.find((f) => f.periodo === periodo);
  if (propios) return { guardados: true, valores: propios.valores, origen: `Guardados para ${nombrePeriodo(periodo)}` };
  const anterior = filas.find((f) => f.periodo < periodo) ?? filas.at(-1);
  if (anterior) {
    return { guardados: false, valores: anterior.valores, origen: `Copiados de ${nombrePeriodo(anterior.periodo)}: revísalos con los indicadores del mes` };
  }
  return { guardados: false, valores: REFERENCIA.valores, origen: `${REFERENCIA.fuente}: revísalos con los indicadores del mes` };
}

/** Contrato que rige el mes: el vigente, o el último que estuvo vigente en esas fechas. */
export async function contratoDelPeriodo(db: Lector, t: Trabajador, periodo: string): Promise<Contrato | null> {
  const { desde, hasta } = limitesPeriodo(periodo);
  const [c] = await db
    .select()
    .from(contratos)
    .where(
      and(
        eq(contratos.empresaId, t.empresaId),
        eq(contratos.trabajadorId, t.id),
        inArray(contratos.estado, ['vigente', 'terminado']),
        lte(contratos.fechaInicio, hasta),
        or(isNull(contratos.fechaTermino), gte(contratos.fechaTermino, desde)),
      ),
    )
    .orderBy(sql`${contratos.estado} = 'vigente' desc`, desc(contratos.fechaInicio))
    .limit(1);
  return c ?? null;
}

export function calcular(t: Trabajador, c: Contrato, datos: DatosLiquidacion, p: Parametros): Calculo {
  return calcularLiquidacion(
    {
      ...datos,
      contrato: {
        tipo: c.tipo,
        sueldoBase: c.sueldoBase,
        jornadaHoras: c.jornadaHoras,
        gratificacion: c.gratificacion,
        colacion: c.colacion,
        movilizacion: c.movilizacion,
      },
      trabajador: {
        afp: t.afp,
        salud: t.salud,
        isapre: t.isapre,
        planIsapreUf: t.planIsapreUf,
        cargasFamiliares: t.cargasFamiliares,
      },
    },
    p,
  );
}

/** Columnas que se guardan sueltas además del cálculo completo. */
export function columnasDeCalculo(calculo: Calculo) {
  return {
    calculo,
    totalImponible: calculo.totalImponible,
    totalHaberes: calculo.totalHaberes,
    asignacionFamiliar: calculo.asignacionFamiliar,
    cotizacionesTrabajador: calculo.cotizacionesTrabajador,
    impuesto: calculo.impuesto,
    otrosDescuentos: calculo.totalOtrosDescuentos,
    liquido: calculo.liquido,
    aportesEmpleador: calculo.totalAportes,
  };
}

/** Liquidaciones vigentes (no anuladas) de un mes. */
export function liquidacionesDelPeriodo(db: Lector, empresaId: number, periodo: string) {
  return db
    .select()
    .from(liquidaciones)
    .where(and(eq(liquidaciones.empresaId, empresaId), eq(liquidaciones.periodo, periodo), sql`${liquidaciones.estado} <> 'anulada'`));
}

/** El mes siguiente a uno "aaaa-mm". */
export function mesSiguiente(periodo: string): string {
  const [a, m] = periodo.split('-').map(Number) as [number, number];
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}

// ─── PDF ─────────────────────────────────────────────────────────────────────

export function pdfLiquidacion(empresa: Empresa, t: Trabajador, c: Contrato, l: Liquidacion): Promise<Buffer> {
  const nombreTrab = nombreCompleto(t);
  const calc = l.calculo;
  const { pdf, listo } = nuevoPdf(`Liquidación de sueldo ${nombrePeriodo(l.periodo)} ${nombreTrab}`, empresa.razonSocial);
  const izq = pdf.page.margins.left;
  const ancho = pdf.page.width - izq - pdf.page.margins.right;

  pdf.fillColor(AZUL).font('Helvetica-Bold').fontSize(12).text(empresa.razonSocial, izq, 50, { width: ancho });
  pdf.fillColor(GRIS).font('Helvetica').fontSize(9).text(`RUT ${formatearRut(empresa.rut)} · ${empresa.direccion}, ${empresa.comuna}`);
  pdf.moveDown(1);
  pdf.fillColor(AZUL).font('Helvetica-Bold').fontSize(14).text('LIQUIDACIÓN DE SUELDO', { width: ancho, align: 'center' });
  pdf.fillColor('#000').font('Helvetica').fontSize(11).text(nombrePeriodo(l.periodo), { width: ancho, align: 'center' });
  if (l.estado !== 'emitida') {
    pdf.moveDown(0.5);
    const texto =
      l.estado === 'anulada'
        ? `ANULADA${l.motivoAnulacion ? `: ${l.motivoAnulacion}` : ''}. No tiene validez.`
        : 'BORRADOR: revísalo antes de emitir. No es una liquidación emitida.';
    pdf.fillColor(ROJO).font('Helvetica-Bold').fontSize(9).text(texto, { width: ancho, align: 'center' });
  }
  pdf.moveDown(1);

  // Datos del trabajador, en dos columnas.
  const datos: [string, string][] = [
    ['Trabajador', nombreTrab],
    ['RUT', formatearRut(t.rut)],
    ['Cargo', c.cargo],
    ['Contrato', NOMBRE_TIPO_CONTRATO[c.tipo]],
    ['Fecha de ingreso', formatearDia(t.fechaIngreso)],
    ['Días trabajados', String(l.diasTrabajados)],
    ['Sueldo base pactado', formatearPesos(c.sueldoBase)],
    ['Base imponible', formatearPesos(calc.baseAfp)],
  ];
  const mitad = ancho / 2;
  let y = pdf.y;
  datos.forEach(([etiqueta, valor], i) => {
    const x = izq + (i % 2) * mitad;
    if (i % 2 === 0 && i > 0) y += 15;
    pdf.fillColor(GRIS).font('Helvetica-Bold').fontSize(9).text(etiqueta, x, y, { width: 100 });
    pdf.fillColor('#000').font('Helvetica').text(valor, x + 100, y, { width: mitad - 110 });
  });
  pdf.y = y + 25;

  // Haberes a la izquierda, descuentos a la derecha.
  const inicio = pdf.y;
  const columna = (x: number, titulo: string, bloques: [string, Linea[], string][], total: [string, number]) => {
    let yy = inicio;
    const w = mitad - 10;
    pdf.rect(x, yy, w, 16).fill('#e0f2fe');
    pdf.fillColor(AZUL).font('Helvetica-Bold').fontSize(9).text(titulo, x + 5, yy + 4, { width: w - 10 });
    yy += 20;
    for (const [subtitulo, lineas, nombreSubtotal] of bloques) {
      if (!lineas.length) continue;
      pdf.fillColor(GRIS).font('Helvetica-Bold').fontSize(8).text(subtitulo.toUpperCase(), x + 5, yy, { width: w - 10 });
      yy += 12;
      for (const ln of lineas) {
        pdf.fillColor('#000').font('Helvetica').fontSize(9).text(ln.concepto, x + 5, yy, { width: w - 90 });
        const alto = pdf.heightOfString(ln.concepto, { width: w - 90 });
        pdf.text(formatearPesos(ln.monto), x + w - 85, yy, { width: 80, align: 'right' });
        yy += Math.max(13, alto + 2);
      }
      const subtotal = lineas.reduce((s, ln) => s + ln.monto, 0);
      pdf.font('Helvetica-Bold').text(nombreSubtotal, x + 5, yy, { width: w - 90 });
      pdf.text(formatearPesos(subtotal), x + w - 85, yy, { width: 80, align: 'right' });
      yy += 18;
    }
    pdf.moveTo(x, yy).lineTo(x + w, yy).lineWidth(0.75).strokeColor('#94a3b8').stroke();
    yy += 4;
    pdf.fillColor('#000').font('Helvetica-Bold').fontSize(10).text(total[0], x + 5, yy, { width: w - 90 });
    pdf.text(formatearPesos(total[1]), x + w - 85, yy, { width: 80, align: 'right' });
    return yy + 18;
  };
  const finIzq = columna(
    izq,
    'HABERES',
    [
      ['Imponibles', calc.haberesImponibles, 'Total imponible'],
      ['No imponibles', calc.haberesNoImponibles, 'Total no imponible'],
    ],
    ['Total haberes', calc.totalHaberes],
  );
  const finDer = columna(
    izq + mitad + 10,
    'DESCUENTOS',
    [
      ['Legales', calc.descuentosLegales, 'Total descuentos legales'],
      ['Otros descuentos', calc.otrosDescuentos, 'Total otros descuentos'],
    ],
    ['Total descuentos', calc.totalDescuentos],
  );
  pdf.y = Math.max(finIzq, finDer) + 6;

  const yLiquido = pdf.y;
  pdf.rect(izq, yLiquido, ancho, 26).fill(AZUL);
  pdf.fillColor('#fff').font('Helvetica-Bold').fontSize(12).text('LÍQUIDO A PAGAR', izq + 10, yLiquido + 8, { width: ancho / 2, lineBreak: false });
  pdf.text(formatearPesos(calc.liquido), izq + ancho / 2, yLiquido + 8, { width: ancho / 2 - 10, align: 'right', lineBreak: false });
  pdf.y = yLiquido + 36;

  pdf.fillColor(GRIS).font('Helvetica').fontSize(8);
  pdf.text(
    `Base tributable ${formatearPesos(calc.baseTributable)}. UF ${String(l.parametros.uf).replace('.', ',')} y UTM ${formatearPesos(l.parametros.utm)} del período. ` +
      `Aportes del empleador, que no se descuentan al trabajador: ${calc.aportesEmpleador.map((a) => `${a.concepto} ${formatearPesos(a.monto)}`).join('; ')}.`,
    izq,
    pdf.y,
    { width: ancho, lineGap: 1 },
  );
  pdf.moveDown(1);
  pdf.fillColor('#000').font('Helvetica').fontSize(9).text(
    `Certifico que he recibido de ${empresa.razonSocial} a mi entera satisfacción el saldo líquido indicado en la presente liquidación, y no tengo cargo ni cobro posterior que hacer por los conceptos de esta liquidación.`,
    { width: ancho, align: 'justify' },
  );
  firmas(pdf, ['EMPLEADOR', empresa.razonSocial], ['TRABAJADOR', nombreTrab, `RUT ${formatearRut(t.rut)}`]);
  pdf.fillColor(GRIS).font('Helvetica').fontSize(7).text(
    l.emitidaEn ? `Emitida el ${fechaLarga(l.emitidaEn.toISOString().slice(0, 10))}.` : '',
    izq,
    pdf.page.height - pdf.page.margins.bottom - 10,
    { width: ancho, align: 'right', lineBreak: false },
  );
  pdf.end();
  return listo;
}
