/**
 * Datos de la empresa de práctica (ficticia) y del caso de noviembre 2026.
 * Archivo generado a partir de los datos del caso: si cambias un monto, revisa también
 * tests/practica.test.ts, que registra el caso completo y compara las cifras esperadas.
 */

export const EMPRESA_PRACTICA = {
  razonSocial: 'Comercial Los Copihues SpA',
  giro: 'Venta al por menor de artículos de librería y oficina',
  direccion: 'Av. Alemania 0845',
  comuna: 'Temuco',
  ciudad: 'Temuco',
  rutDelCaso: '76.548.213-5',
} as const;

/** Cuentas que se agregan al plan base. */
export const CUENTAS_EXTRA_PRACTICA = [
  { codigo: '4.1.10', nombre: 'Publicidad', tipo: 'perdida', imputable: true },
  { codigo: '4.1.11', nombre: 'Fletes y despachos', tipo: 'perdida', imputable: true },
] as const;

export const TERCEROS_PRACTICA = [
  {
    rut: '78.114.502-5',
    razonSocial: 'Colegio Particular Araucanía Ltda.',
    giro: 'Educación básica y media',
    direccion: 'Los Pinos 1450',
    comuna: 'Temuco',
    ciudad: 'Temuco',
    email: 'compras@colegioaraucania.example',
    telefono: '+56 45 2211 001',
    esCliente: true,
    esProveedor: false,
    plazoPagoDias: 30,
  },
  {
    rut: '77.320.918-9',
    razonSocial: 'Constructora Cautín SpA',
    giro: 'Construcción de edificios',
    direccion: 'Camino Labranza 3200',
    comuna: 'Temuco',
    ciudad: 'Temuco',
    email: 'adquisiciones@constructoracautin.example',
    telefono: '+56 45 2211 002',
    esCliente: true,
    esProveedor: false,
    plazoPagoDias: 30,
  },
  {
    rut: '76.902.341-0',
    razonSocial: 'Estudio Jurídico Pérez y Asociados Ltda.',
    giro: 'Servicios jurídicos',
    direccion: 'Bulnes 655 of. 402',
    comuna: 'Temuco',
    ciudad: 'Temuco',
    email: 'contacto@perezasociados.example',
    telefono: '+56 45 2211 003',
    esCliente: true,
    esProveedor: false,
    plazoPagoDias: 15,
  },
  {
    rut: '77.655.120-1',
    razonSocial: 'Centro Médico Los Lagos SpA',
    giro: 'Actividades de atención médica',
    direccion: 'Av. Caupolicán 980',
    comuna: 'Temuco',
    ciudad: 'Temuco',
    email: 'administracion@cmloslagos.example',
    telefono: '+56 45 2211 004',
    esCliente: true,
    esProveedor: false,
    plazoPagoDias: 30,
  },
  {
    rut: '96.812.330-0',
    razonSocial: 'Distribuidora de Papeles del Sur S.A.',
    giro: 'Venta al por mayor de papel y cartón',
    direccion: 'Av. Pedro de Valdivia 2300',
    comuna: 'Temuco',
    ciudad: 'Temuco',
    email: 'ventas@papelesdelsur.example',
    telefono: '+56 45 2211 005',
    esCliente: false,
    esProveedor: true,
    plazoPagoDias: 30,
  },
  {
    rut: '76.233.871-8',
    razonSocial: 'Importadora Útiles Escolares Ltda.',
    giro: 'Importación de artículos de librería',
    direccion: 'San Martín 870',
    comuna: 'Santiago',
    ciudad: 'Santiago',
    email: 'ventas@utilesescolares.example',
    telefono: '+56 2 2211 006',
    esCliente: false,
    esProveedor: true,
    plazoPagoDias: 30,
  },
  {
    rut: '76.455.098-6',
    razonSocial: 'Inmobiliaria Plaza Temuco SpA',
    giro: 'Arriendo de inmuebles',
    direccion: 'Prat 540',
    comuna: 'Temuco',
    ciudad: 'Temuco',
    email: 'cobranza@plazatemuco.example',
    telefono: '+56 45 2211 007',
    esCliente: false,
    esProveedor: true,
    plazoPagoDias: 0,
  },
  {
    rut: '96.771.450-K',
    razonSocial: 'Eléctrica Ñielol S.A.',
    giro: 'Distribución de energía eléctrica',
    direccion: 'Av. Balmaceda 1220',
    comuna: 'Temuco',
    ciudad: 'Temuco',
    email: 'clientes@electricanielol.example',
    telefono: '+56 45 2211 008',
    esCliente: false,
    esProveedor: true,
    plazoPagoDias: 15,
  },
  {
    rut: '77.018.236-0',
    razonSocial: 'Transportes Rápido Cautín Ltda.',
    giro: 'Transporte de carga por carretera',
    direccion: 'Ruta 5 Sur km 672',
    comuna: 'Padre Las Casas',
    ciudad: 'Temuco',
    email: 'facturacion@rapidocautin.example',
    telefono: '+56 45 2211 009',
    esCliente: false,
    esProveedor: true,
    plazoPagoDias: 0,
  },
];

/** costoInicial y stockInicial son null en los servicios. */
export const PRODUCTOS_PRACTICA = [
  {
    codigo: 'P-001',
    nombre: 'Resma papel carta 500 hojas',
    tipo: 'producto',
    unidad: 'UN',
    precioNeto: 4200,
    costoInicial: 2900,
    stockInicial: 120,
  },
  {
    codigo: 'P-002',
    nombre: 'Resma papel oficio 500 hojas',
    tipo: 'producto',
    unidad: 'UN',
    precioNeto: 4800,
    costoInicial: 3300,
    stockInicial: 80,
  },
  {
    codigo: 'P-003',
    nombre: 'Cuaderno universitario 100 hojas',
    tipo: 'producto',
    unidad: 'UN',
    precioNeto: 1890,
    costoInicial: 1100,
    stockInicial: 200,
  },
  {
    codigo: 'P-004',
    nombre: 'Lápiz pasta azul, caja de 50',
    tipo: 'producto',
    unidad: 'CJ',
    precioNeto: 6500,
    costoInicial: 4000,
    stockInicial: 40,
  },
  {
    codigo: 'P-005',
    nombre: 'Archivador lomo ancho',
    tipo: 'producto',
    unidad: 'UN',
    precioNeto: 2300,
    costoInicial: 1400,
    stockInicial: 100,
  },
  {
    codigo: 'P-006',
    nombre: 'Tóner láser negro compatible',
    tipo: 'producto',
    unidad: 'UN',
    precioNeto: 24900,
    costoInicial: 15500,
    stockInicial: 15,
  },
  {
    codigo: 'P-007',
    nombre: 'Corchetera metálica',
    tipo: 'producto',
    unidad: 'UN',
    precioNeto: 5900,
    costoInicial: 3600,
    stockInicial: 25,
  },
  {
    codigo: 'P-008',
    nombre: 'Caja de corchetes 26/6',
    tipo: 'producto',
    unidad: 'CJ',
    precioNeto: 990,
    costoInicial: 520,
    stockInicial: 150,
  },
  {
    codigo: 'P-009',
    nombre: 'Calculadora de escritorio 12 dígitos',
    tipo: 'producto',
    unidad: 'UN',
    precioNeto: 8900,
    costoInicial: 5400,
    stockInicial: 20,
  },
  { codigo: 'P-010', nombre: 'Carpeta con acoclip', tipo: 'producto', unidad: 'UN', precioNeto: 390, costoInicial: 180, stockInicial: 300 },
  {
    codigo: 'S-001',
    nombre: 'Servicio de impresión y anillado',
    tipo: 'servicio',
    unidad: 'UN',
    precioNeto: 2500,
    costoInicial: null,
    stockInicial: null,
  },
  {
    codigo: 'S-002',
    nombre: 'Despacho a domicilio',
    tipo: 'servicio',
    unidad: 'UN',
    precioNeto: 3500,
    costoInicial: null,
    stockInicial: null,
  },
];

export const FECHA_APERTURA_PRACTICA = '2026-11-01';
/** Asiento de apertura: Mercaderías es el valor del inventario inicial y Capital cuadra el asiento. */
export const APERTURA_PRACTICA = [
  { codigo: '1.1.01', debe: 200000, haber: 0 },
  { codigo: '1.1.02', debe: 8000000, haber: 0 },
  { codigo: '1.2.01', debe: 1500000, haber: 0 },
  { codigo: '1.2.02', debe: 1200000, haber: 0 },
  { codigo: '1.1.05', debe: 1694500, haber: 0 },
  { codigo: '3.1.01', debe: 0, haber: 12594500 },
];

export interface PasoCaso {
  n: number;
  fecha: string;
  texto: string;
  pantalla: string;
}

export const CASO_NOVIEMBRE: PasoCaso[] = [
  {
    n: 1,
    fecha: '2026-11-02',
    texto:
      'Registra la factura de compra N° 45821 de Distribuidora de Papeles del Sur S.A.: 100 × Resma papel carta 500 hojas a $2.950 y 50 × Resma papel oficio 500 hojas a $3.350 (netos, más IVA). Vence el 02-12-2026.',
    pantalla: 'Compras → Nueva compra → Factura',
  },
  {
    n: 2,
    fecha: '2026-11-03',
    texto:
      'Emite la factura N° 1 a Colegio Particular Araucanía Ltda.: 40 × Resma papel carta 500 hojas a $4.200, 120 × Cuaderno universitario 100 hojas a $1.890 y 30 × Archivador lomo ancho a $2.300 (precios netos).',
    pantalla: 'Ventas → Nuevo documento → Factura',
  },
  {
    n: 3,
    fecha: '2026-11-04',
    texto:
      'Emite la boleta N° 1 por una venta en el local: 2 × Corchetera metálica a $5.900 y 4 × Caja de corchetes 26/6 a $990 (precios netos).',
    pantalla: 'Ventas → Nuevo documento → Boleta',
  },
  {
    n: 4,
    fecha: '2026-11-05',
    texto:
      'Registra la factura exenta N° 1203 de Inmobiliaria Plaza Temuco SpA: Arriendo local comercial noviembre 2026 por $650.000. Marca la línea como exenta (sin IVA).',
    pantalla: 'Compras → Nueva compra → Factura (línea exenta)',
  },
  {
    n: 5,
    fecha: '2026-11-05',
    texto: 'Paga por transferencia la factura exenta N° 1203 de Inmobiliaria Plaza Temuco SpA: $650.000.',
    pantalla: 'Compras → abre la factura → Registrar pago',
  },
  {
    n: 6,
    fecha: '2026-11-07',
    texto:
      'Emite la factura N° 2 a Constructora Cautín SpA: 4 × Tóner láser negro compatible a $24.900, 3 × Calculadora de escritorio 12 dígitos a $8.900 y 1 × Despacho a domicilio a $3.500 (precios netos).',
    pantalla: 'Ventas → Nuevo documento → Factura',
  },
  {
    n: 7,
    fecha: '2026-11-08',
    texto:
      'Emite la nota de crédito N° 1 a Colegio Particular Araucanía Ltda. sobre la factura N° 1: 10 × Archivador lomo ancho a $2.300. Motivo: Devolución de 10 archivadores dañados. La mercadería vuelve a bodega.',
    pantalla: 'Ventas → abre la factura N° 1 → Nota de crédito',
  },
  {
    n: 8,
    fecha: '2026-11-10',
    texto:
      'Registra la factura de compra N° 7789 de Importadora Útiles Escolares Ltda.: 150 × Cuaderno universitario 100 hojas a $1.150, 10 × Tóner láser negro compatible a $15.800 y 200 × Carpeta con acoclip a $190 (netos, más IVA). Vence el 10-12-2026.',
    pantalla: 'Compras → Nueva compra → Factura',
  },
  {
    n: 9,
    fecha: '2026-11-13',
    texto:
      'Registra la factura de compra N° 3345 de Eléctrica Ñielol S.A.: Consumo eléctrico octubre 2026 por $85.000 (netos, más IVA). Vence el 28-11-2026.',
    pantalla: 'Compras → Nueva compra → Factura',
  },
  {
    n: 10,
    fecha: '2026-11-14',
    texto: 'Cobra por transferencia la factura N° 1 de Colegio Particular Araucanía Ltda.: $524.552 (el total menos la nota de crédito).',
    pantalla: 'Ventas → abre la factura → Registrar cobro',
  },
  {
    n: 11,
    fecha: '2026-11-15',
    texto:
      'Emite la factura N° 3 a Estudio Jurídico Pérez y Asociados Ltda.: 30 × Resma papel carta 500 hojas a $4.200, 5 × Lápiz pasta azul, caja de 50 a $6.500 y 20 × Servicio de impresión y anillado a $2.500 (precios netos).',
    pantalla: 'Ventas → Nuevo documento → Factura',
  },
  {
    n: 12,
    fecha: '2026-11-17',
    texto:
      'Registra la nota de crédito N° 912 de Distribuidora de Papeles del Sur S.A. sobre su factura N° 45821: 10 × Resma papel oficio 500 hojas a $3.350. Motivo: Devolución de 10 resmas oficio con humedad. La mercadería sale de bodega de vuelta al proveedor.',
    pantalla: 'Compras → Nueva compra → Nota de crédito',
  },
  {
    n: 13,
    fecha: '2026-11-18',
    texto:
      'Emite la boleta N° 2 por una venta en el local: 10 × Cuaderno universitario 100 hojas a $1.890 y 20 × Carpeta con acoclip a $390 (precios netos).',
    pantalla: 'Ventas → Nuevo documento → Boleta',
  },
  {
    n: 14,
    fecha: '2026-11-19',
    texto:
      'Registra la factura de compra N° 556 de Transportes Rápido Cautín Ltda.: Flete Santiago-Temuco, mercadería factura 7789 por $40.000 (netos, más IVA). Vence el 19-11-2026.',
    pantalla: 'Compras → Nueva compra → Factura',
  },
  {
    n: 15,
    fecha: '2026-11-19',
    texto: 'Paga por transferencia la factura N° 556 de Transportes Rápido Cautín Ltda.: $47.600.',
    pantalla: 'Compras → abre la factura → Registrar pago',
  },
  {
    n: 16,
    fecha: '2026-11-20',
    texto:
      'Paga por transferencia la factura N° 45821 de Distribuidora de Papeles del Sur S.A.: $510.510 (el total menos la nota de crédito N° 912).',
    pantalla: 'Compras → abre la factura → Registrar pago',
  },
  {
    n: 17,
    fecha: '2026-11-20',
    texto: 'Paga por transferencia la factura N° 3345 de Eléctrica Ñielol S.A.: $101.150.',
    pantalla: 'Compras → abre la factura → Registrar pago',
  },
  {
    n: 18,
    fecha: '2026-11-21',
    texto:
      'Emite la factura N° 4 a Centro Médico Los Lagos SpA: 25 × Resma papel oficio 500 hojas a $4.800, 20 × Archivador lomo ancho a $2.300, 2 × Calculadora de escritorio 12 dígitos a $8.900 y 30 × Caja de corchetes 26/6 a $990 (precios netos).',
    pantalla: 'Ventas → Nuevo documento → Factura',
  },
  {
    n: 19,
    fecha: '2026-11-25',
    texto: 'Cobra por transferencia la factura N° 2 de Constructora Cautín SpA: $154.462.',
    pantalla: 'Ventas → abre la factura → Registrar cobro',
  },
  {
    n: 20,
    fecha: '2026-11-26',
    texto:
      'Paga por transferencia la factura N° 7789 de Importadora Útiles Escolares Ltda.: $200.000 (abono parcial; queda un saldo de $238.515).',
    pantalla: 'Compras → abre la factura → Registrar pago',
  },
  {
    n: 21,
    fecha: '2026-11-28',
    texto:
      'El banco cobró $9.900 de comisión de mantención de la cuenta corriente. Registra un asiento manual: Gastos bancarios al debe y Banco al haber.',
    pantalla: 'Contabilidad → Nuevo asiento',
  },
  {
    n: 22,
    fecha: '2026-11-30',
    texto:
      'Emite la boleta N° 3 por una venta en el local: 5 × Resma papel carta 500 hojas a $4.200 y 4 × Servicio de impresión y anillado a $2.500 (precios netos).',
    pantalla: 'Ventas → Nuevo documento → Boleta',
  },
];

/** Lo que debería quedar registrado al terminar el caso. Sirve para la revisión del profesor. */
export const ESPERADO_NOVIEMBRE = {
  periodo: '2026-11',
  ventas: [
    { tipo: 'factura', folio: 1, total: 551922 },
    { tipo: 'boleta', folio: 1, total: 18754 },
    { tipo: 'factura', folio: 2, total: 154462 },
    { tipo: 'nota_credito', folio: 1, total: 27370 },
    { tipo: 'factura', folio: 3, total: 248115 },
    { tipo: 'boleta', folio: 2, total: 31773 },
    { tipo: 'factura', folio: 4, total: 254065 },
    { tipo: 'boleta', folio: 3, total: 36890 },
  ],
  compras: [
    { tipo: 'factura', folio: 45821, rut: '96.812.330-0', total: 550375 },
    { tipo: 'factura', folio: 1203, rut: '76.455.098-6', total: 650000 },
    { tipo: 'factura', folio: 7789, rut: '76.233.871-8', total: 438515 },
    { tipo: 'factura', folio: 3345, rut: '96.771.450-K', total: 101150 },
    { tipo: 'nota_credito', folio: 912, rut: '96.812.330-0', total: 39865 },
    { tipo: 'factura', folio: 556, rut: '77.018.236-0', total: 47600 },
  ],
  ivaDebito: 202551,
  ivaCredito: 175275,
  porCobrar: 502180,
  porPagar: 238515,
  stock: {
    'P-001': 145,
    'P-002': 95,
    'P-003': 220,
    'P-004': 35,
    'P-005': 60,
    'P-006': 21,
    'P-007': 23,
    'P-008': 116,
    'P-009': 15,
    'P-010': 480,
  },
};
