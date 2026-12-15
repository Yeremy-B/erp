CREATE TYPE "public"."estado_documento_venta" AS ENUM('emitido', 'anulado');--> statement-breakpoint
CREATE TYPE "public"."tipo_documento_venta" AS ENUM('cotizacion', 'factura', 'boleta', 'nota_credito');--> statement-breakpoint
CREATE TABLE "documento_venta_lineas" (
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
CREATE TABLE "documentos_venta" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"tipo" "tipo_documento_venta" NOT NULL,
	"folio" integer NOT NULL,
	"estado" "estado_documento_venta" DEFAULT 'emitido' NOT NULL,
	"fecha" date NOT NULL,
	"fecha_vencimiento" date,
	"tercero_id" integer,
	"cliente_rut" varchar(12),
	"cliente_razon_social" varchar(200),
	"cliente_giro" varchar(200),
	"cliente_direccion" varchar(200),
	"cliente_comuna" varchar(100),
	"cliente_ciudad" varchar(100),
	"neto" bigint NOT NULL,
	"exento" bigint NOT NULL,
	"iva" bigint NOT NULL,
	"total" bigint NOT NULL,
	"referencia_id" integer,
	"motivo" varchar(200),
	"observaciones" varchar(1000),
	"creado_por" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"anulado_por" integer,
	"anulado_en" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "documento_venta_lineas" ADD CONSTRAINT "documento_venta_lineas_documento_id_documentos_venta_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos_venta"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documento_venta_lineas" ADD CONSTRAINT "documento_venta_lineas_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_venta" ADD CONSTRAINT "documentos_venta_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_venta" ADD CONSTRAINT "documentos_venta_tercero_id_terceros_id_fk" FOREIGN KEY ("tercero_id") REFERENCES "public"."terceros"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_venta" ADD CONSTRAINT "documentos_venta_referencia_id_documentos_venta_id_fk" FOREIGN KEY ("referencia_id") REFERENCES "public"."documentos_venta"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_venta" ADD CONSTRAINT "documentos_venta_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_venta" ADD CONSTRAINT "documentos_venta_anulado_por_usuarios_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "documento_venta_lineas_documento_idx" ON "documento_venta_lineas" USING btree ("documento_id");--> statement-breakpoint
CREATE UNIQUE INDEX "documentos_venta_folio_uq" ON "documentos_venta" USING btree ("empresa_id","tipo","folio");--> statement-breakpoint
CREATE INDEX "documentos_venta_fecha_idx" ON "documentos_venta" USING btree ("empresa_id","fecha");--> statement-breakpoint
CREATE INDEX "documentos_venta_tercero_idx" ON "documentos_venta" USING btree ("empresa_id","tercero_id");--> statement-breakpoint
CREATE INDEX "documentos_venta_referencia_idx" ON "documentos_venta" USING btree ("referencia_id");