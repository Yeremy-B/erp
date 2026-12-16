import PDFDocument from 'pdfkit';
import { marcarSiEsPractica } from './pdfPractica.ts';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/index.ts';
import { contratos, empresas, trabajadores, vacaciones } from '../db/schema.ts';
import { formatearRut } from '../../shared/rut.ts';
import { formatearDia, formatearPesos, hoyIso } from '../../shared/formato.ts';
import {
  diasDevengados,
  NOMBRE_AFP,
  NOMBRE_SALUD,
  NOMBRE_TIPO_CUENTA_BANCO,
  nombreCompleto,
} from '../../shared/rrhh.ts';

export type Trabajador = typeof trabajadores.$inferSelect;
export type Contrato = typeof contratos.$inferSelect;
export type Vacacion = typeof vacaciones.$inferSelect;
export type Empresa = typeof empresas.$inferSelect;
type Lector = Pick<Db, 'select'>;

export async function obtenerTrabajador(db: Lector, empresaId: number, id: number): Promise<Trabajador | null> {
  const [t] = await db
    .select()
    .from(trabajadores)
    .where(and(eq(trabajadores.id, id), eq(trabajadores.empresaId, empresaId)));
  return t ?? null;
}

export async function obtenerEmpresa(db: Lector, empresaId: number): Promise<Empresa> {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, empresaId));
  if (!e) throw new Error('Empresa no encontrada');
  return e;
}

export interface SaldoVacaciones {
  /** Fecha a la que se calcula: hoy, o el término si ya se fue. */
  al: string;
  devengados: number;
  ajuste: number;
  tomados: number;
  /** Pedidos que aún no se aprueban ni rechazan. */
  pendientes: number;
  saldo: number;
}

const dosDecimales = (n: number) => Math.round(n * 100) / 100;

/** Saldo de feriado legal: lo devengado más el ajuste, menos lo aprobado. */
export async function saldoVacaciones(db: Lector, t: Trabajador): Promise<SaldoVacaciones> {
  const hoy = hoyIso();
  const al = t.fechaTermino && t.fechaTermino < hoy ? t.fechaTermino : hoy;
  const [sumas] = await db
    .select({
      tomados: sql<string>`coalesce(sum(${vacaciones.dias}) filter (where ${vacaciones.estado} = 'aprobada'), 0)`,
      pendientes: sql<string>`coalesce(sum(${vacaciones.dias}) filter (where ${vacaciones.estado} = 'solicitada'), 0)`,
    })
    .from(vacaciones)
    .where(and(eq(vacaciones.empresaId, t.empresaId), eq(vacaciones.trabajadorId, t.id)));
  const devengados = diasDevengados(t.fechaIngreso, al);
  const tomados = Number(sumas?.tomados ?? 0);
  const pendientes = Number(sumas?.pendientes ?? 0);
  return {
    al,
    devengados: dosDecimales(devengados),
    ajuste: t.vacacionesAjuste,
    tomados: dosDecimales(tomados),
    pendientes: dosDecimales(pendientes),
    saldo: dosDecimales(devengados + t.vacacionesAjuste - tomados),
  };
}

// ─── PDF ─────────────────────────────────────────────────────────────────────

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "2026-12-15" → "15 de diciembre de 2026" */
export function fechaLarga(dia: string): string {
  const [a, m, d] = dia.split('-').map(Number) as [number, number, number];
  return `${d} de ${MESES[m - 1]} de ${a}`;
}

export const AZUL = '#0c4a6e';
export const GRIS = '#475569';
export const ROJO = '#b91c1c';

export function nuevoPdf(titulo: string, autor: string) {
  const pdf = new PDFDocument({
    size: 'LETTER',
    margins: { top: 50, bottom: 55, left: 60, right: 60 },
    info: { Title: titulo, Author: autor, Creator: 'ERP' },
  });
  const partes: Buffer[] = [];
  pdf.on('data', (c: Buffer) => partes.push(c));
  marcarSiEsPractica(pdf);
  const listo = new Promise<Buffer>((resolve, reject) => {
    pdf.on('end', () => resolve(Buffer.concat(partes)));
    pdf.on('error', reject);
  });
  return { pdf, listo };
}

export function firmas(pdf: PDFKit.PDFDocument, izquierda: string[], derecha: string[]) {
  const izq = pdf.page.margins.left;
  const ancho = pdf.page.width - izq - pdf.page.margins.right;
  if (pdf.y > pdf.page.height - pdf.page.margins.bottom - 110) pdf.addPage();
  const y = pdf.y + 60;
  const anchoFirma = (ancho - 60) / 2;
  pdf.lineWidth(0.75).strokeColor('#000');
  pdf.moveTo(izq, y).lineTo(izq + anchoFirma, y).stroke();
  pdf.moveTo(izq + anchoFirma + 60, y).lineTo(izq + ancho, y).stroke();
  pdf.fillColor('#000').font('Helvetica').fontSize(9);
  pdf.text(izquierda.join('\n'), izq, y + 5, { width: anchoFirma, align: 'center' });
  pdf.text(derecha.join('\n'), izq + anchoFirma + 60, y + 5, { width: anchoFirma, align: 'center' });
}

function clausulasGratificacion(c: Contrato): string {
  if (c.gratificacion === 'art50') {
    return 'El empleador pagará al trabajador una gratificación legal mensual equivalente al 25% de lo devengado en el respectivo mes por concepto de remuneraciones mensuales, con un tope anual de 4,75 ingresos mínimos mensuales, de acuerdo con el artículo 50 del Código del Trabajo. Lo así pagado se entiende como anticipo de la gratificación que pudiera corresponder por el artículo 47.';
  }
  if (c.gratificacion === 'art47') {
    return 'El empleador pagará al trabajador la gratificación que corresponda conforme al artículo 47 del Código del Trabajo, en la proporción de las utilidades líquidas que se repartan, una vez determinadas al cierre del ejercicio.';
  }
  return 'Las partes dejan constancia de que no corresponde el pago de gratificación legal, por no reunir el empleador los requisitos del artículo 47 del Código del Trabajo.';
}

function textoPlazo(c: Contrato, t: Trabajador): string {
  if (c.tipo === 'indefinido') return 'El presente contrato es de duración indefinida.';
  if (c.tipo === 'plazo_fijo') {
    return `El presente contrato es a plazo fijo y durará hasta el ${fechaLarga(c.fechaTermino!)}. Si el trabajador continúa prestando servicios con conocimiento del empleador después de esa fecha, el contrato se transformará en indefinido (artículo 159 N° 4 del Código del Trabajo).`;
  }
  return `El presente contrato se celebra por la obra o faena descrita en la cláusula primera, y se estima que terminará el ${fechaLarga(c.fechaTermino!)}, o antes si la obra concluye (artículo 159 N° 5 del Código del Trabajo). ${t.nombres} será informado de su término con la debida anticipación.`;
}

/**
 * Contrato de trabajo con las menciones del artículo 10 del Código del Trabajo. Es un modelo:
 * la empresa debe revisarlo (idealmente con un abogado o asesor laboral) antes de firmarlo.
 */
export function pdfContrato(empresa: Empresa, t: Trabajador, c: Contrato): Promise<Buffer> {
  const nombreTrab = nombreCompleto(t);
  const { pdf, listo } = nuevoPdf(`Contrato de trabajo ${nombreTrab}`, empresa.razonSocial);
  const izq = pdf.page.margins.left;
  const ancho = pdf.page.width - izq - pdf.page.margins.right;

  if (c.estado === 'borrador') {
    pdf.fillColor(ROJO).font('Helvetica-Bold').fontSize(8);
    pdf.text('MODELO EN BORRADOR: revísalo antes de firmar. No reemplaza la asesoría de un abogado o asesor laboral.', izq, 30, {
      width: ancho,
      align: 'center',
    });
  }
  pdf.fillColor(AZUL).font('Helvetica-Bold').fontSize(14).text('CONTRATO INDIVIDUAL DE TRABAJO', izq, 55, { width: ancho, align: 'center' });
  pdf.moveDown(1);

  const parrafo = (texto: string) => {
    pdf.fillColor('#000').font('Helvetica').fontSize(10).text(texto, { width: ancho, align: 'justify', lineGap: 2 });
    pdf.moveDown(0.6);
  };
  const clausula = (titulo: string, texto: string) => {
    pdf.fillColor('#000').font('Helvetica-Bold').fontSize(10).text(`${titulo} `, { width: ancho, align: 'justify', lineGap: 2, continued: true });
    pdf.font('Helvetica').text(texto, { width: ancho, align: 'justify', lineGap: 2 });
    pdf.moveDown(0.6);
  };

  const domicilioEmpresa = `${empresa.direccion}, comuna de ${empresa.comuna}, ${empresa.ciudad}`;
  const domicilioTrab = [t.direccion, t.comuna ? `comuna de ${t.comuna}` : null, t.ciudad].filter(Boolean).join(', ') || '________________';
  const nacimiento = t.fechaNacimiento ? `nacido(a) el ${fechaLarga(t.fechaNacimiento)}` : 'nacido(a) el ________________';

  parrafo(
    `En ${empresa.ciudad}, a ${fechaLarga(c.fechaInicio)}, entre ${empresa.razonSocial}, RUT ${formatearRut(empresa.rut)}, con domicilio en ${domicilioEmpresa}, representada por don(ña) ________________________, RUT ____________, en adelante "el empleador", y don(ña) ${nombreTrab}, RUT ${formatearRut(t.rut)}, de nacionalidad ${t.nacionalidad.toLowerCase()}, ${nacimiento}${t.estadoCivil ? `, estado civil ${t.estadoCivil.toLowerCase()}` : ''}, con domicilio en ${domicilioTrab}, en adelante "el trabajador", se ha convenido el siguiente contrato individual de trabajo:`,
  );

  clausula('PRIMERO. Naturaleza de los servicios.', `El trabajador se obliga a desempeñarse como ${c.cargo}, realizando las siguientes funciones: ${c.funciones}`);
  clausula(
    'SEGUNDO. Lugar de trabajo.',
    `Los servicios se prestarán en ${c.lugarTrabajo}, sin perjuicio de que el empleador pueda destinarlo a otro lugar o ciudad conforme al artículo 12 del Código del Trabajo, siempre que se trate de labores similares y no le cause menoscabo.`,
  );
  clausula(
    'TERCERO. Jornada de trabajo.',
    `La jornada ordinaria será de ${String(c.jornadaHoras).replace('.', ',')} horas semanales, distribuidas de la siguiente forma: ${c.distribucionJornada}. Dentro de la jornada se otorgará un descanso para colación de al menos media hora, que no se considera trabajada.`,
  );

  const pagos = [`un sueldo base mensual de ${formatearPesos(c.sueldoBase)}`];
  if (c.colacion > 0) pagos.push(`una asignación de colación de ${formatearPesos(c.colacion)} mensuales`);
  if (c.movilizacion > 0) pagos.push(`una asignación de movilización de ${formatearPesos(c.movilizacion)} mensuales`);
  const formaPago = t.banco && t.numeroCuentaBanco
    ? `mediante depósito en la ${t.tipoCuentaBanco ? NOMBRE_TIPO_CUENTA_BANCO[t.tipoCuentaBanco].toLowerCase() : 'cuenta'} N° ${t.numeroCuentaBanco} del ${t.banco}`
    : 'mediante transferencia electrónica a la cuenta que el trabajador indique';
  clausula(
    'CUARTO. Remuneración.',
    `El empleador pagará al trabajador ${pagos.join(', ')}. ${c.colacion > 0 || c.movilizacion > 0 ? 'Las asignaciones de colación y movilización no son imponibles ni tributables, por compensar gastos del trabajador. ' : ''}La remuneración se pagará por mes vencido, a más tardar el último día hábil de cada mes, ${formaPago}. De ella se deducirán los impuestos, las cotizaciones de seguridad social y los demás descuentos que establece la ley.`,
  );
  clausula('QUINTO. Gratificación.', clausulasGratificacion(c));

  const prevision = [
    t.afp ? `AFP ${NOMBRE_AFP[t.afp]}` : 'la AFP que el trabajador informe',
    t.salud === 'isapre' ? `Isapre ${t.isapre ?? ''}`.trim() : NOMBRE_SALUD[t.salud],
  ];
  clausula(
    'SEXTO. Previsión.',
    `El trabajador declara estar afiliado a ${prevision[0]} y a ${prevision[1]}, en las que el empleador enterará las cotizaciones que correspondan.`,
  );
  clausula(
    'SÉPTIMO. Obligaciones del trabajador.',
    'El trabajador se obliga a cumplir fielmente las instrucciones que le imparta el empleador, a respetar el Reglamento Interno de Orden, Higiene y Seguridad, y a guardar reserva de la información de la empresa a que tenga acceso con motivo de su trabajo.',
  );
  clausula('OCTAVO. Feriado.', 'El trabajador tendrá derecho a un feriado anual de 15 días hábiles con remuneración íntegra, en los términos de los artículos 67 y siguientes del Código del Trabajo.');
  clausula('NOVENO. Duración.', textoPlazo(c, t));
  let n = 'DÉCIMO';
  if (c.otrasClausulas) {
    clausula('DÉCIMO. Otros pactos.', c.otrasClausulas);
    n = 'UNDÉCIMO';
  }
  clausula(
    `${n}. Fecha de ingreso y ejemplares.`,
    `El trabajador ingresó al servicio del empleador el ${fechaLarga(t.fechaIngreso)}. Este contrato se firma en dos ejemplares, quedando uno en poder de cada parte. El trabajador declara recibir su ejemplar en este acto.`,
  );

  firmas(pdf, ['EMPLEADOR', empresa.razonSocial, `RUT ${formatearRut(empresa.rut)}`], ['TRABAJADOR', nombreTrab, `RUT ${formatearRut(t.rut)}`]);
  pdf.end();
  return listo;
}

/** Comprobante de feriado (vacaciones) para firmar, con el saldo que queda después. */
export function pdfComprobanteVacaciones(empresa: Empresa, t: Trabajador, v: Vacacion, saldo: SaldoVacaciones): Promise<Buffer> {
  const nombreTrab = nombreCompleto(t);
  const { pdf, listo } = nuevoPdf(`Comprobante de feriado ${nombreTrab}`, empresa.razonSocial);
  const izq = pdf.page.margins.left;
  const ancho = pdf.page.width - izq - pdf.page.margins.right;

  pdf.fillColor(AZUL).font('Helvetica-Bold').fontSize(12).text(empresa.razonSocial, izq, 50, { width: ancho });
  pdf.fillColor(GRIS).font('Helvetica').fontSize(9).text(`RUT ${formatearRut(empresa.rut)} · ${empresa.direccion}, ${empresa.comuna}`);
  pdf.moveDown(1.5);
  pdf.fillColor(AZUL).font('Helvetica-Bold').fontSize(14).text('COMPROBANTE DE FERIADO LEGAL', { width: ancho, align: 'center' });
  pdf.moveDown(1);

  const filas: [string, string][] = [
    ['Trabajador', nombreTrab],
    ['RUT', formatearRut(t.rut)],
    ['Cargo', t.cargo ?? ''],
    ['Fecha de ingreso', formatearDia(t.fechaIngreso)],
    ['Desde', formatearDia(v.desde)],
    ['Hasta', formatearDia(v.hasta)],
    ['Días hábiles', String(v.dias).replace('.', ',')],
    ['Saldo después de este feriado', `${String(saldo.saldo).replace('.', ',')} días hábiles al ${formatearDia(saldo.al)}`],
  ];
  for (const [etiqueta, valor] of filas) {
    const y = pdf.y;
    pdf.fillColor(GRIS).font('Helvetica-Bold').fontSize(10).text(etiqueta, izq, y, { width: 190 });
    pdf.fillColor('#000').font('Helvetica').text(valor, izq + 200, y, { width: ancho - 200 });
    pdf.moveDown(0.4);
  }
  pdf.moveDown(1);
  pdf.fillColor('#000').font('Helvetica').fontSize(10).text(
    `Por medio del presente, ${empresa.razonSocial} otorga a don(ña) ${nombreTrab} ${String(v.dias).replace('.', ',')} días hábiles de feriado legal, entre el ${fechaLarga(v.desde)} y el ${fechaLarga(v.hasta)}, ambos inclusive, con remuneración íntegra, conforme a los artículos 67 y siguientes del Código del Trabajo. El trabajador deberá reintegrarse a sus labores el día hábil siguiente al término del feriado.`,
    izq,
    pdf.y,
    { width: ancho, align: 'justify', lineGap: 2 },
  );
  if (v.estado !== 'aprobada') {
    pdf.moveDown(1);
    pdf.fillColor(ROJO).font('Helvetica-Bold').text(`ESTADO: ${v.estado.toUpperCase()}. Este comprobante solo vale para un feriado aprobado.`);
  }
  firmas(pdf, ['EMPLEADOR', empresa.razonSocial], ['TRABAJADOR', nombreTrab, `RUT ${formatearRut(t.rut)}`]);
  pdf.end();
  return listo;
}
