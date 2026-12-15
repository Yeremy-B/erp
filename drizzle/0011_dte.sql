CREATE TYPE "public"."ambiente_dte" AS ENUM('simulacion', 'certificacion');--> statement-breakpoint
CREATE TYPE "public"."estado_dte" AS ENUM('pendiente', 'enviado', 'aceptado', 'aceptado_reparos', 'rechazado', 'error');--> statement-breakpoint
CREATE TYPE "public"."proveedor_dte" AS ENUM('simulado', 'libredte');--> statement-breakpoint
CREATE TABLE "configuracion_dte" (
	"empresa_id" integer PRIMARY KEY NOT NULL,
	"proveedor" "proveedor_dte" NOT NULL,
	"giro" varchar(80) NOT NULL,
	"actecos" jsonb NOT NULL,
	"codigo_sucursal" integer,
	"resolucion_numero" integer NOT NULL,
	"resolucion_fecha" date NOT NULL,
	"actualizado_por" integer,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "emisiones_dte" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"documento_venta_id" integer NOT NULL,
	"proveedor" "proveedor_dte" NOT NULL,
	"ambiente" "ambiente_dte" NOT NULL,
	"tipo_dte" smallint NOT NULL,
	"folio_dte" integer,
	"estado" "estado_dte" DEFAULT 'pendiente' NOT NULL,
	"track_id" varchar(40),
	"mensaje" varchar(1000),
	"xml_documento_id" integer,
	"pdf_documento_id" integer,
	"emitido_por" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "configuracion_dte" ADD CONSTRAINT "configuracion_dte_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_dte" ADD CONSTRAINT "configuracion_dte_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emisiones_dte" ADD CONSTRAINT "emisiones_dte_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emisiones_dte" ADD CONSTRAINT "emisiones_dte_documento_venta_id_documentos_venta_id_fk" FOREIGN KEY ("documento_venta_id") REFERENCES "public"."documentos_venta"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emisiones_dte" ADD CONSTRAINT "emisiones_dte_xml_documento_id_documentos_id_fk" FOREIGN KEY ("xml_documento_id") REFERENCES "public"."documentos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emisiones_dte" ADD CONSTRAINT "emisiones_dte_pdf_documento_id_documentos_id_fk" FOREIGN KEY ("pdf_documento_id") REFERENCES "public"."documentos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emisiones_dte" ADD CONSTRAINT "emisiones_dte_emitido_por_usuarios_id_fk" FOREIGN KEY ("emitido_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "emisiones_dte_documento_uq" ON "emisiones_dte" USING btree ("documento_venta_id");--> statement-breakpoint
CREATE UNIQUE INDEX "emisiones_dte_folio_uq" ON "emisiones_dte" USING btree ("empresa_id","ambiente","tipo_dte","folio_dte") WHERE "emisiones_dte"."folio_dte" is not null;