# ERP

ERP web para pymes chilenas: contabilidad, recursos humanos, ventas, compras e inventario, con documentos reales que se suben y se descargan.

Se construye por etapas, en el orden del informe de investigación. Esta rama contiene hasta la **etapa 9 (facturación electrónica en ambiente de pruebas)**.

## Plan por etapas

| Etapa | Qué incluye | Estado |
| --- | --- | --- |
| 0. Base | Acceso con roles, varias empresas, datos de la empresa, usuarios, documentos (subir y descargar), RUT, IVA, auditoría | Lista |
| 1. Maestros | Plan de cuentas (importar y exportar Excel, plan base), clientes, proveedores, productos y servicios, todos con importación y exportación a Excel | Lista |
| 2. Ventas | Cotización, factura, boleta y nota de crédito internas, con PDF y listado a Excel | Lista |
| 3. Inventario | Bodegas, stock por bodega, inventario inicial desde Excel, ajustes y traspasos, kardex, costo promedio | Lista |
| 4. Compras | Facturas y notas de crédito de proveedores, pagos, cuentas por pagar, libro de compras a Excel | Lista |
| 5. Contabilidad | Asientos manuales y automáticos, asientos desde Excel, libro diario, mayor y balance de 8 columnas exportables a Excel | Lista |
| 6. Reportes | Cobros de facturas, libros de compra y venta, IVA mensual, por cobrar y por pagar por antigüedad, estado de resultados y balance general, todo exportable a Excel | Lista |
| 7. RR.HH. | Ficha del trabajador, contratos (PDF generado y versión firmada subida), documentos por trabajador, vacaciones, portal del trabajador | Lista |
| 8. Remuneraciones | Liquidación en PDF, Previred, Libro de Remuneraciones Electrónico, finiquitos, centralización contable | Lista |
| 9. Facturación electrónica | Emisión de DTE a través de un proveedor autorizado por el SII, en ambiente de pruebas, o en simulación sin cuenta de proveedor | Lista (pruebas) |

Las remuneraciones van al final porque sus reglas cambian seguido (la reforma previsional de agosto de 2026 agregó cotizaciones del empleador y un campo nuevo en Previred).

## Tecnologías

- Frontend: React + TypeScript con Vite y Tailwind CSS (`client/`)
- Backend: Node.js + Express en TypeScript (`server/`)
- Base de datos: PostgreSQL con Drizzle ORM (sirve uno local o Supabase)
- Código común a ambos lados: `shared/` (RUT, IVA, formatos, validaciones)
- Pruebas: Vitest

## Requisitos

- Node.js 20 o superior
- Una base PostgreSQL: local, o gratuita en [Supabase](https://supabase.com)

## Instalación

```bash
npm install
cp .env.example .env
```

Completa `.env`:

- `DATABASE_URL`: la conexión a PostgreSQL.
  - Local: `postgres://usuario:clave@localhost:5432/erp`
  - Supabase: en tu proyecto, botón **Connect** → copia la cadena URI y reemplaza `[YOUR-PASSWORD]` por la clave de la base. Si tu red no conecta con la conexión directa, usa la del **Session pooler**.
- `JWT_SECRET`: un texto largo y aleatorio. Puedes generarlo así:

  ```bash
  node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
  ```

El archivo `.env` nunca se sube al repositorio (está en `.gitignore`). Este repositorio es público.

## Uso

```bash
npm run dev
```

Abre http://localhost:5173. Al arrancar, el servidor crea o actualiza las tablas solo.

La primera vez, la página pide crear la cuenta de administración y los datos de la empresa. Después, desde **Configuración → Usuarios**, puedes agregar personas con rol de ventas o contabilidad; cada una recibe una contraseña temporal que debe cambiar al entrar.

Para producción:

```bash
npm run build
npm start
```

`npm start` sirve la API y la página desde el mismo puerto (`PORT`, por defecto 3000).

## Pruebas

```bash
npm test
```

Las pruebas de RUT, IVA, formatos, documentos y lectura de Excel corren siempre. Las de la API necesitan una base PostgreSQL **vacía y solo para pruebas**, porque la borran entera:

```bash
TEST_DATABASE_URL=postgres://usuario:clave@localhost:5432/erp_test npm test
```

## Cambios en la base de datos

1. Edita `server/db/schema.ts`.
2. Genera la migración: `npm run db:generate`.
3. Revisa el SQL nuevo en `drizzle/` y súbelo junto al cambio. El servidor lo aplica al arrancar (o a mano con `npm run db:migrate`).

## Reglas que siguen todos los módulos

1. **Varias empresas:** cada tabla de negocio lleva `empresa_id`, y la API filtra siempre por la empresa activa de la sesión, que se comprueba en la base en cada petición.
2. **Pesos enteros:** los montos se guardan sin decimales, y el IVA (19 %) se calcula solo en `shared/montos.ts`.
3. **RUT:** se valida con su dígito verificador (módulo 11) en la página y en el servidor, y se guarda como `12345678-5`.
4. **Asientos cuadrados:** la suma del debe es igual a la del haber, en la página y en el servidor.
5. **Documentos emitidos no se editan ni se borran:** se corrigen con nota de crédito.
6. **Auditoría:** las acciones importantes quedan registradas en la tabla `auditoria`.

## Maestros y Excel

- **Plan de cuentas:** se carga desde Excel (columnas Código, Nombre, Tipo, Imputable, Activa) o se parte con un plan base para pymes. Lo ven todos los roles; lo cambian administración y contabilidad.
- **Clientes y proveedores:** una sola ficha por RUT; una empresa puede ser cliente y proveedor a la vez.
- **Productos y servicios:** código, unidad, precio neto en pesos y si es exento de IVA.
- Cada lista tiene **plantilla**, **importar** y **exportar** en `.xlsx`. La importación primero revisa el archivo y muestra los errores por fila; recién al confirmar guarda, todo o nada. Si el código o RUT ya existe, se actualiza solo con las columnas que trae el Excel.
- Los encabezados se reconocen sin importar tildes ni mayúsculas, y con nombres comunes (por ejemplo "Cód." o "Descripción").

## Ventas

- **Documentos:** cotización, factura, boleta y nota de crédito. Cada tipo lleva su propio folio correlativo por empresa, sin saltos ni repetidos.
- **Son internos hasta emitirlos como DTE.** Mientras no se emitan en **Facturación electrónica**, no van al SII: el PDF lo dice en rojo ("documento interno sin validez tributaria") y los folios son solo de este sistema. Sirven para ordenar las ventas, cotizar y tener los montos listos para contabilidad.
- **Montos:** precio neto por línea, cantidades con hasta 3 decimales, descuento en pesos por línea y líneas exentas. Cada línea se redondea al peso y el IVA se calcula una vez sobre el neto total.
- **Cotizaciones:** duran 30 días, se pueden anular y se convierten en factura o boleta una sola vez.
- **Notas de crédito:** corrigen una factura o boleta del mismo cliente y no pueden superar lo que queda por corregir. Las facturas y boletas no se anulan ni se editan.
- **Vencimiento:** la factura vence según el plazo de pago del cliente.
- **Cobros:** se registran sobre cada factura (transferencia, cheque, efectivo, tarjeta u otro) sin pasar de lo que queda por cobrar. Las boletas se consideran cobradas al emitirse. Todos pueden registrar un cobro; eliminarlo es de administración y contabilidad.
- **Permisos:** todos ven las ventas; emiten administración y ventas; contabilidad puede emitir notas de crédito.
- **Stock:** las facturas y boletas descuentan de la bodega elegida los productos (no los servicios ni las líneas libres). Se puede vender sin stock: la bodega queda en negativo (en rojo en Inventario) hasta que entre la mercadería. La nota de crédito devuelve la mercadería a la misma bodega, salvo que sea solo una rebaja de precio.
- **Descargas:** PDF de cada documento y listado a Excel con filtros, con las notas de crédito en negativo para que la suma dé la venta real.

## Inventario

- **Bodegas:** la empresa parte con una bodega principal; administración puede crear más. Una bodega con stock no se desactiva.
- **Stock por bodega** y **costo promedio ponderado** por producto: cada entrada recalcula el promedio; las salidas, ventas y traspasos salen a ese costo.
- **Ventas sin stock:** solo las ventas pueden dejar una bodega en negativo; los ajustes, traspasos y devoluciones a proveedor exigen stock. Lo vendido sin stock sale al costo promedio (o al último costo conocido del producto). Cuando entra la mercadería que lo cubre, la diferencia con su costo real queda en el kardex como "Ajuste de costo por venta sin stock" y la centralización la suma al costo de ventas, así el promedio de lo que queda es el de la compra.
- **Inventario inicial desde Excel** (Bodega, Código, Cantidad, Costo unitario): se revisa antes de guardar y se carga una vez por producto y bodega. Las cantidades aceptan decimales a la chilena ("1,5"); "1.234" se lee como mil doscientos treinta y cuatro.
- **Movimientos a mano:** entrada (con costo, o al promedio si se deja vacío), salida con motivo obligatorio (merma, consumo) y traspaso entre bodegas. No se puede sacar más de lo que hay.
- **Kardex** de cada producto con el saldo después de cada movimiento, y **existencias a Excel** con su valor.
- Los movimientos no se editan ni se borran: se corrigen con otro movimiento.

## Compras

- **Facturas y notas de crédito de proveedores**, con el folio del proveedor. El mismo documento del mismo proveedor no se registra dos veces.
- **IVA del papel:** si el proveedor calculó el IVA con unos pesos de diferencia (hasta 10), se registra el IVA que trae el documento.
- **Vencimiento** según el plazo de pago del proveedor, editable.
- **Stock:** los productos de una factura entran a la bodega elegida al costo neto de cada línea (el IVA es crédito fiscal, no costo). Una nota de crédito con devolución los saca al mismo costo con que entraron; si es solo una rebaja de precio, no mueve stock.
- **Pagos:** se registran sobre cada factura (transferencia, cheque, efectivo, tarjeta u otro) sin pasar del saldo. Un pago mal ingresado se elimina y queda en la auditoría.
- **Anular:** un documento registrado por error se anula con un motivo. Una factura con pagos o notas de crédito vigentes no se anula, y tampoco si su mercadería ya se vendió.
- **Por pagar:** saldo por proveedor, separando lo vencido de lo que vence más adelante, exportable a Excel.
- **Libro de compras a Excel** con filtros; las notas de crédito van en negativo y los anulados en cero.
- **Archivos del proveedor:** el PDF o XML se adjunta en la misma compra y queda también en Documentos.
- **Cargar desde XML:** al registrar una factura se puede subir el XML de la factura electrónica del proveedor (un DTE o un EnvioDTE con un solo documento, tipos 33 y 34). Llena el folio, las fechas, las líneas y el IVA; busca al proveedor por RUT y ofrece registrarlo con los datos del XML; avisa si la factura es para otro RUT o si ya está registrada. Las líneas llegan sin producto: si la mercadería debe entrar a bodega, se elige el producto en cada una. El XML queda adjunto a la compra. La firma del documento no se verifica.
- Registran, anulan y pagan administración y contabilidad; ventas solo consulta.

## Contabilidad

- **Asientos manuales:** fecha, glosa y líneas con cuenta, detalle, debe y haber. Solo cuentas imputables y activas. El número es correlativo por año y no se repite. La pantalla muestra lo que falta para cuadrar y no deja guardar un asiento descuadrado.
- **Corregir y anular:** un asiento manual se corrige conservando su número; uno anulado queda en el libro diario con su motivo y deja de sumar. Todo queda en la auditoría.
- **Asientos desde Excel** (Asiento, Fecha, Glosa, Cuenta, Detalle, Debe, Haber): las filas con el mismo número forman un asiento. Se revisa antes de guardar, con los errores por fila, y se guarda todo o nada. Cada asiento recibe el número que le toca en el sistema.
- **Centralización mensual:** un asiento por mes y tipo, con fecha del último día del mes:
  - Ventas: clientes contra ventas e IVA débito; las notas de crédito restan.
  - Compras: proveedores contra mercaderías (lo que entró a bodega), gastos (el resto) e IVA crédito.
  - Cobros a clientes: caja (efectivo) o banco contra clientes. Las boletas entran a caja el mismo mes.
  - Pagos a proveedores: contra caja (efectivo) o banco (lo demás).
  - Costo de ventas: costo promedio de lo vendido contra mercaderías, más los ajustes de lo vendido sin stock.
  - Remuneraciones: de las liquidaciones emitidas, gasto en remuneraciones y leyes sociales contra remuneraciones por pagar (líquido), leyes sociales por pagar (cotizaciones y aportes, menos la asignación familiar), impuesto único por pagar y anticipos.

  Si después cambian los documentos del mes, la pantalla lo avisa y al volver a centralizar el asiento se reemplaza con el mismo número. Un asiento centralizado no se edita a mano.
- **Cuentas de integración:** las cuentas que usa la centralización se eligen una vez; el sistema sugiere las del plan base.
- **Lo que va con asiento manual:** la apertura del año, el inventario inicial y los ajustes de inventario (mermas, entradas sin factura), el pago de sueldos y cotizaciones, y cualquier otro movimiento sin documento en el sistema.
- **Libro mayor** por cuenta con saldo anterior y saldo después de cada movimiento. Las cuentas de resultado parten de cero cada 1 de enero.
- **Balance de 8 columnas** con la utilidad o pérdida del período, para cualquier rango de fechas.
- **Excel:** libro diario, mayor y balance se descargan en `.xlsx`.
- Contabilidad la ven y usan administración y contabilidad. Una cuenta con movimientos no se borra ni deja de ser imputable: se desactiva.

## Reportes

- **Libros de compra y venta** por mes, con resumen por tipo de documento y las notas de crédito restando. El de ventas es interno hasta la facturación electrónica.
- **IVA mensual:** débito menos crédito, con el remanente que pasa de un mes al siguiente (también entre años). Es una estimación para preparar el F29: no reajusta el remanente ni incluye PPM o retenciones.
- **Por cobrar y por pagar** por cliente o proveedor, repartido por días de atraso (por vencer, 1 a 30, 31 a 60, 61 a 90, más de 90), con el detalle de cada factura.
- **Estado de resultados** para un rango de fechas y **balance general** a una fecha, agrupados según el plan de cuentas. Salen de los asientos vigentes, así que las ventas y compras aparecen una vez centralizadas. El balance muestra el resultado del ejercicio y, si falta el asiento de cierre, el de años anteriores.
- **Inicio** muestra las ventas y compras del mes y lo que hay por cobrar y por pagar, con lo vencido.
- Todo se descarga en Excel. Los libros y los saldos los ven todos; el IVA, el estado de resultados y el balance son de administración y contabilidad.

## Recursos humanos

- **Ficha del trabajador** con datos personales, AFP, salud y cuenta para el pago. Se cargan a mano o desde Excel (con plantilla) y se exportan a Excel.
- **Contratos:** se arman en el sistema y se descargan en PDF con las cláusulas del art. 10 del Código del Trabajo. Es un modelo: hay que revisarlo antes de firmar. Mientras está en borrador se puede editar y el PDF lo dice en rojo. Al marcarlo vigente, el contrato anterior termina y el cargo de la ficha se actualiza. La versión firmada se sube y queda junto al contrato. Avisa si la jornada pasa el máximo legal (42 horas desde abril de 2026, 40 desde abril de 2028).
- **Documentos por trabajador** (liquidaciones, certificados, anexos, licencias…). Al subir uno se elige si el trabajador lo ve en su portal. No aparecen en la sección general de Documentos.
- **Vacaciones:** 1,25 días hábiles por mes completo trabajado, sin contar sábados, domingos ni feriados. RR.HH. las registra (aprobadas o por aprobar) y aprueba o rechaza las que piden los trabajadores. Las aprobadas tienen comprobante en PDF. El **feriado progresivo** no se calcula solo: se suma con el ajuste de días cuando el trabajador acredita sus años. **La lista de feriados está en `shared/rrhh.ts` y hay que actualizarla cada año.**
- **Desvincular** guarda la fecha y la causal, termina los contratos vigentes y suspende el acceso al portal. Se puede reincorporar. El finiquito llega con el resto de remuneraciones.
- **Portal del trabajador:** desde la ficha se le da acceso con su email. Si no tenía cuenta, se crea con una contraseña temporal que se muestra una sola vez. El trabajador ve sus datos, sus contratos, los documentos visibles para él y su saldo de vacaciones, y pide vacaciones (no más que su saldo). No ve nada más del sistema.
- **Roles:** RR.HH. lo ven administración y el rol "Recursos humanos". Las fichas no las ven ventas ni contabilidad. Un usuario interno que además tiene ficha ve "Mi portal" en el menú.

## Remuneraciones

- **Parámetros del mes:** UF, UTM, ingreso mínimo, topes imponibles, tasa de cada AFP, SIS, aportes de la reforma previsional, seguro de cesantía, mutual y tramos de asignación familiar. Se guardan por mes. El primer mes parte con los indicadores de Previred de noviembre de 2026 y cada mes nuevo copia los del último guardado. **Hay que revisarlos cada mes con los indicadores que publica Previred antes de calcular.** No se calcula nada sin guardarlos.
- **Liquidaciones:** "Generar borradores" crea una por trabajador con contrato en el mes, con los días que corresponden (30 si trabajó el mes completo; los días calendario si entró o salió a mitad de mes). En cada borrador se ajustan días, horas extra, bonos (imponibles o no) y otros descuentos.
- **Cálculo:** sueldo proporcional, horas extra con 50 % de recargo, gratificación del art. 50 con tope de 4,75 ingresos mínimos al año, colación y movilización, asignación familiar según tramo, AFP y salud con tope de 90 UF, adicional del plan de isapre, seguro de cesantía con tope de 135,2 UF (el trabajador solo con contrato indefinido), impuesto único con la tabla en UTM y aportes del empleador. Avisa si el sueldo queda bajo el mínimo, si falta la AFP o el plan de isapre, y si los otros descuentos pasan del 15 %.
- **Emitir** fija la liquidación, guarda el PDF en los documentos del trabajador y lo deja visible en su portal. Una emitida no se edita: se anula con motivo (sale del portal y de la centralización) y se hace otra.
- **Libro de remuneraciones** del mes en Excel, con totales.
- **Archivo Previred** (formato de largo fijo por posición, versión de julio de 2025 con la reforma: 105 campos, 861 caracteres por trabajador) y **Libro de Remuneraciones Electrónico** para la Dirección del Trabajo (CSV separado por punto y coma). Se arman con las liquidaciones emitidas y usan tres datos de la empresa que van en los parámetros del mes: organismo de la Ley 16.744, caja de compensación y código de la comuna donde se trabaja. Si falta algo en una ficha (sexo, isapre que no se reconoce, causal de término), la descarga dice qué corregir. **Por confirmar con los validadores de Previred y de la DT antes de usarlos en serio:** el aporte de 0,1 % del empleador a la cuenta individual no tiene campo propio en el formato de Previred que se revisó; el LRE todavía no tiene columnas publicadas para los aportes de la reforma (no se informan y no suman en el total de aportes); y el manual del LRE no fija el texto del encabezado, que va como "Nombre(código)".
- **Finiquito:** para un trabajador desvinculado (la causal se elige al desvincular). Calcula la indemnización por años de servicio (30 días por año y fracción sobre seis meses, tope de 11 años y base máxima de 90 UF) y el aviso previo cuando la causal es del art. 161 o 163 bis, y el feriado pendiente pasado a días corridos. Se agregan otros haberes y descuentos. El PDF queda en los documentos del trabajador, oculto en su portal: es un modelo que se firma ante ministro de fe o en el portal de la DT, y la versión firmada se sube a la ficha.
- **No considera todavía:** APV, trabajo pesado, pensionados ni mayores de 65 años, licencias médicas, el seguro de cesantía después de 11 años de contrato, semana corrida ni la reliquidación de la asignación familiar con el tramo que informa el IPS. Esos casos se ajustan a mano. **Cada liquidación es un cálculo para revisar**, no reemplaza la revisión de quien lleva las remuneraciones.

## Facturación electrónica

- **Proveedor autorizado:** el sistema no firma ni envía al SII por su cuenta. Usa un proveedor que lo hace (por ahora [LibreDTE](https://www.libredte.cl)) o una **simulación** que arma el XML con el formato del SII, sin firma ni timbre, para probar el flujo sin cuenta.
- **Solo ambiente de pruebas:** con LibreDTE los documentos van a certificación del SII. La emisión en producción no está habilitada en esta etapa. Los PDF dicen "simulación" o "ambiente de pruebas" y que no tienen validez tributaria.
- **Configuración** (Ventas → Facturación electrónica, solo administración): proveedor, giro como lo conoce el SII, códigos de actividad económica, sucursal y resolución.
- **Emitir:** desde el detalle de cada factura, boleta o nota de crédito. Factura con líneas exentas y afectas va como factura (33), solo exentas como factura exenta (34); igual con boletas (39 y 41). La nota de crédito (61) necesita que el documento que corrige ya esté emitido como DTE en el mismo ambiente, y lo referencia con código 1 (anula) o 3 (corrige montos).
- Se guardan el XML y el PDF del proveedor en Documentos, el folio del SII y el estado (enviado, aceptado, con reparos, rechazado, error). Un envío con error o rechazo se puede volver a emitir.
- **Para usar LibreDTE:** crear la cuenta de la empresa, subir el certificado digital y los folios (CAF) de certificación en LibreDTE, y poner en `.env` `LIBREDTE_HASH` (la clave de API del usuario) y, si corresponde, `LIBREDTE_URL`. Estas claves nunca van en el código ni en la base.

## Modo práctica

Para que un curso practique con el ERP sin datos reales. Cada alumno trabaja en su propia empresa ficticia y el profesor revisa a todos.

- **Quién administra:** el administrador de una empresa normal (la del colegio o la de quien instaló el sistema). Entra a **Modo práctica → Panel del modo práctica**.
- **Alumnos:** se agregan en el panel, uno por línea (`Nombre, email`). A cada uno se le crea la empresa **Comercial Los Copihues SpA** con un RUT ficticio distinto (desde 77.900.001-K) y queda como su administrador. La contraseña temporal se muestra una sola vez y deben cambiarla al entrar.
- **Datos de ejemplo** (`shared/practica.ts`): plan de cuentas base más Publicidad y Fletes, 9 clientes y proveedores, 12 productos, inventario inicial en la bodega principal y asiento de apertura del 01-11-2026. Todo es ficticio (correos `.example`).
- **Caso de noviembre 2026:** 22 movimientos (compras, ventas, notas de crédito, cobros, pagos y un asiento) que el alumno ve en **Caso práctico**. El ERP compara lo que registró con la solución: documentos por folio y total, IVA débito y crédito, saldos por cobrar y por pagar, y stock final de cada producto. El alumno ve si cada punto cuadra; quien revisa ve además la cifra esperada.
- **Profesores:** se agregan en el panel. Ven la empresa de cada alumno, su avance, y dejan nota (1,0 a 7,0) y comentario. Pueden entrar a mirar los datos de un alumno, pero el servidor rechaza cualquier cambio (solo lectura).
- **Reiniciar:** el alumno (o quien administra) puede dejar su empresa como al principio. Se borra lo que registró y se conservan las revisiones del profesor.
- **Sin validez:** los PDF de una empresa de práctica llevan la marca "DOCUMENTO DE PRÁCTICA" y la facturación electrónica funciona solo en simulación.

## Documentos

- Formatos: PDF, PNG, JPG, Word (.docx), Excel (.xlsx), CSV, XML y texto, hasta 10 MB.
- El servidor revisa que el contenido corresponda a la extensión (un `.pdf` debe ser de verdad un PDF).
- Se guardan en PostgreSQL, así funcionan en cualquier hosting. Si crecen mucho, se pueden pasar a un almacenamiento de archivos sin cambiar la API.
- Se descargan siempre como adjunto. Eliminar queda solo para administración.

## Estructura

```
client/            Página (React)
  src/pages/       Pantallas
  src/components/  Menú, formularios y piezas comunes
server/            API (Express)
  db/              Esquema y migraciones
  middleware/      Sesión, empresa activa y roles
  routes/          Rutas de la API
  services/        Sesión, auditoría, documentos, Excel, ventas y PDF
shared/            Código común: RUT, IVA, formatos, validaciones, plan de cuentas
drizzle/           Migraciones SQL generadas
tests/             Pruebas
```
