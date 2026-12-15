CREATE TYPE "public"."estado_asiento" AS ENUM('vigente', 'anulado');--> statement-breakpoint
CREATE TYPE "public"."origen_asiento" AS ENUM('manual', 'excel', 'centralizacion');--> statement-breakpoint
CREATE TABLE "asiento_lineas" (
	"id" serial PRIMARY KEY NOT NULL,
	"asiento_id" integer NOT NULL,
	"empresa_id" integer NOT NULL,
	"orden" integer NOT NULL,
	"cuenta_id" integer NOT NULL,
	"debe" bigint DEFAULT 0 NOT NULL,
	"haber" bigint DEFAULT 0 NOT NULL,
	"detalle" varchar(200)
);
--> statement-breakpoint
CREATE TABLE "asientos" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"anio" integer NOT NULL,
	"numero" integer NOT NULL,
	"fecha" date NOT NULL,
	"glosa" varchar(200) NOT NULL,
	"origen" "origen_asiento" NOT NULL,
	"estado" "estado_asiento" DEFAULT 'vigente' NOT NULL,
	"centralizacion" varchar(40),
	"creado_por" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"editado_por" integer,
	"editado_en" timestamp with time zone,
	"anulado_por" integer,
	"anulado_en" timestamp with time zone,
	"motivo_anulacion" varchar(200)
);
--> statement-breakpoint
CREATE TABLE "configuracion_contable" (
	"empresa_id" integer PRIMARY KEY NOT NULL,
	"cuenta_clientes" integer,
	"cuenta_ventas" integer,
	"cuenta_iva_debito" integer,
	"cuenta_proveedores" integer,
	"cuenta_mercaderias" integer,
	"cuenta_gastos" integer,
	"cuenta_iva_credito" integer,
	"cuenta_costo_ventas" integer,
	"cuenta_banco" integer,
	"cuenta_caja" integer,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "asiento_lineas" ADD CONSTRAINT "asiento_lineas_asiento_id_asientos_id_fk" FOREIGN KEY ("asiento_id") REFERENCES "public"."asientos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asiento_lineas" ADD CONSTRAINT "asiento_lineas_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asiento_lineas" ADD CONSTRAINT "asiento_lineas_cuenta_id_cuentas_id_fk" FOREIGN KEY ("cuenta_id") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_editado_por_usuarios_id_fk" FOREIGN KEY ("editado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asientos" ADD CONSTRAINT "asientos_anulado_por_usuarios_id_fk" FOREIGN KEY ("anulado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_clientes_cuentas_id_fk" FOREIGN KEY ("cuenta_clientes") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_ventas_cuentas_id_fk" FOREIGN KEY ("cuenta_ventas") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_iva_debito_cuentas_id_fk" FOREIGN KEY ("cuenta_iva_debito") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_proveedores_cuentas_id_fk" FOREIGN KEY ("cuenta_proveedores") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_mercaderias_cuentas_id_fk" FOREIGN KEY ("cuenta_mercaderias") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_gastos_cuentas_id_fk" FOREIGN KEY ("cuenta_gastos") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_iva_credito_cuentas_id_fk" FOREIGN KEY ("cuenta_iva_credito") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_costo_ventas_cuentas_id_fk" FOREIGN KEY ("cuenta_costo_ventas") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_banco_cuentas_id_fk" FOREIGN KEY ("cuenta_banco") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_caja_cuentas_id_fk" FOREIGN KEY ("cuenta_caja") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asiento_lineas_asiento_idx" ON "asiento_lineas" USING btree ("asiento_id");--> statement-breakpoint
CREATE INDEX "asiento_lineas_cuenta_idx" ON "asiento_lineas" USING btree ("empresa_id","cuenta_id");--> statement-breakpoint
CREATE UNIQUE INDEX "asientos_numero_uq" ON "asientos" USING btree ("empresa_id","anio","numero");--> statement-breakpoint
CREATE UNIQUE INDEX "asientos_centralizacion_uq" ON "asientos" USING btree ("empresa_id","centralizacion") WHERE "asientos"."estado" = 'vigente' and "asientos"."centralizacion" is not null;--> statement-breakpoint
CREATE INDEX "asientos_fecha_idx" ON "asientos" USING btree ("empresa_id","fecha");