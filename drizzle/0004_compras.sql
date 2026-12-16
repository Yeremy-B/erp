CREATE TYPE "public"."estado_documento_compra" AS ENUM('registrado', 'anulado');--> statement-breakpoint
CREATE TYPE "public"."medio_pago" AS ENUM('transferencia', 'cheque', 'efectivo', 'tarjeta', 'otro');--> statement-breakpoint
CREATE TYPE "public"."tipo_documento_compra" AS ENUM('factura', 'nota_credito');--> statement-breakpoint
ALTER TYPE "public"."tipo_movimiento" ADD VALUE 'compra';--> statement-breakpoint
ALTER TYPE "public"."tipo_movimiento" ADD VALUE 'devolucion_compra';--> statement-breakpoint
ALTER TYPE "public"."tipo_movimiento" ADD VALUE 'anulacion_compra';--> statement-breakpoint
CREATE TABLE "documento_compra_lineas" (
	"id" serial PRIMARY KEY NOT NULL,
	"documento_id" integer NOT NULL,
	"orden" integer NOT NULL,
	"producto_id" integer,
	"codigo" varchar(40),
	"descripcion" varchar(300) NOT NULL,
	"cantidad" numeric(14, 3) NOT NULL,
	"unidad" varchar(20) NOT NULL,
	"precio_unitario" bigint NOT NULL,
	"descuento" bigint DEFAULT 0 NOT NULL,
	"exento" boolean DEFAULT false NOT NULL,
	"monto" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documentos_compra" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"tipo" "tipo_documento_compra" NOT NULL,
	"folio" bigint NOT NULL,
	"estado" "estado_documento_compra" DEFAULT 'registrado' NOT NULL,
	"fecha" date NOT NULL,
	"fecha_vencimiento" date,
	"tercero_id" integer NOT NULL,
	"proveedor_rut" varchar(12) NOT NULL,
	"proveedor_razon_social" varchar(200) NOT NULL,
	"neto" bigint NOT NULL,
	"exento" bigint NOT NULL,
	"iva" bigint NOT NULL,
	"total" bigint NOT NULL,
	"referencia_id" integer,
	"bodega_id" integer,
	"motivo" varchar(200),
	"observaciones" varchar(1000),
	"creado_por" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"anulado_por" integer,
	"anulado_en" timestamp with time zone,
	"motivo_anulacion" varchar(200)
);
--> statement-breakpoint
CREATE TABLE "pagos_compra" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"documento_id" integer NOT NULL,
	"fecha" date NOT NULL,
	"monto" bigint NOT NULL,
	"medio" "medio_pago" NOT NULL,
	"referencia" varchar(60),
	"nota" varchar(200),
	"creado_por" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "movimientos_inventario" ADD COLUMN "documento_compra_id" integer;--> statement-breakpoint
ALTER TABLE "documento_compra_lineas" ADD CONSTRAINT "documento_compra_lineas_documento_id_documentos_compra_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos_compra"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documento_compra_lineas" ADD CONSTRAINT "documento_compra_lineas_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD CONSTRAINT "documentos_compra_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD CONSTRAINT "documentos_compra_tercero_id_terceros_id_fk" FOREIGN KEY ("tercero_id") REFERENCES "public"."terceros"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD CONSTRAINT "documentos_compra_referencia_id_documentos_compra_id_fk" FOREIGN KEY ("referencia_id") REFERENCES "public"."documentos_compra"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD CONSTRAINT "documentos_compra_bodega_id_bodegas_id_fk" FOREIGN KEY ("bodega_id") REFERENCES "public"."bodegas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD CONSTRAINT "documentos_compra_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_compra" ADD CONSTRAINT "documentos_compra_anulado_por_usuarios_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_compra" ADD CONSTRAINT "pagos_compra_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_compra" ADD CONSTRAINT "pagos_compra_documento_id_documentos_compra_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos_compra"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pagos_compra" ADD CONSTRAINT "pagos_compra_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "documento_compra_lineas_documento_idx" ON "documento_compra_lineas" USING btree ("documento_id");--> statement-breakpoint
CREATE UNIQUE INDEX "documentos_compra_folio_uq" ON "documentos_compra" USING btree ("empresa_id","tercero_id","tipo","folio") WHERE "documentos_compra"."estado" = 'registrado';--> statement-breakpoint
CREATE INDEX "documentos_compra_fecha_idx" ON "documentos_compra" USING btree ("empresa_id","fecha");--> statement-breakpoint
CREATE INDEX "documentos_compra_tercero_idx" ON "documentos_compra" USING btree ("empresa_id","tercero_id");--> statement-breakpoint
CREATE INDEX "documentos_compra_referencia_idx" ON "documentos_compra" USING btree ("referencia_id");--> statement-breakpoint
CREATE INDEX "pagos_compra_documento_idx" ON "pagos_compra" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "pagos_compra_fecha_idx" ON "pagos_compra" USING btree ("empresa_id","fecha");--> statement-breakpoint
ALTER TABLE "movimientos_inventario" ADD CONSTRAINT "movimientos_inventario_documento_compra_id_documentos_compra_id_fk" FOREIGN KEY ("documento_compra_id") REFERENCES "public"."documentos_compra"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "movimientos_documento_compra_idx" ON "movimientos_inventario" USING btree ("documento_compra_id");