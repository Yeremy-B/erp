CREATE TYPE "public"."estado_liquidacion" AS ENUM('borrador', 'emitida', 'anulada');--> statement-breakpoint
CREATE TABLE "liquidaciones" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"trabajador_id" integer NOT NULL,
	"contrato_id" integer NOT NULL,
	"periodo" varchar(7) NOT NULL,
	"estado" "estado_liquidacion" DEFAULT 'borrador' NOT NULL,
	"dias_trabajados" integer NOT NULL,
	"horas_extra" numeric(6, 2) DEFAULT 0 NOT NULL,
	"bonos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"descuentos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"parametros" jsonb NOT NULL,
	"calculo" jsonb NOT NULL,
	"total_imponible" bigint NOT NULL,
	"total_haberes" bigint NOT NULL,
	"asignacion_familiar" bigint NOT NULL,
	"cotizaciones_trabajador" bigint NOT NULL,
	"impuesto" bigint NOT NULL,
	"otros_descuentos" bigint NOT NULL,
	"liquido" bigint NOT NULL,
	"aportes_empleador" bigint NOT NULL,
	"documento_id" integer,
	"motivo_anulacion" varchar(200),
	"creado_por" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"emitida_por" integer,
	"emitida_en" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "parametros_remuneracion" (
	"empresa_id" integer NOT NULL,
	"periodo" varchar(7) NOT NULL,
	"valores" jsonb NOT NULL,
	"actualizado_por" integer,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parametros_remuneracion_empresa_id_periodo_pk" PRIMARY KEY("empresa_id","periodo")
);
--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD COLUMN "cuenta_remuneraciones" integer;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD COLUMN "cuenta_leyes_sociales" integer;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD COLUMN "cuenta_remuneraciones_por_pagar" integer;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD COLUMN "cuenta_leyes_sociales_por_pagar" integer;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD COLUMN "cuenta_impuesto_unico" integer;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD COLUMN "cuenta_anticipos_remuneraciones" integer;--> statement-breakpoint
ALTER TABLE "trabajadores" ADD COLUMN "cargas_familiares" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "trabajadores" ADD COLUMN "plan_isapre_uf" numeric(8, 4);--> statement-breakpoint
ALTER TABLE "liquidaciones" ADD CONSTRAINT "liquidaciones_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidaciones" ADD CONSTRAINT "liquidaciones_trabajador_id_trabajadores_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "public"."trabajadores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidaciones" ADD CONSTRAINT "liquidaciones_contrato_id_contratos_id_fk" FOREIGN KEY ("contrato_id") REFERENCES "public"."contratos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidaciones" ADD CONSTRAINT "liquidaciones_documento_id_documentos_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidaciones" ADD CONSTRAINT "liquidaciones_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liquidaciones" ADD CONSTRAINT "liquidaciones_emitida_por_usuarios_id_fk" FOREIGN KEY ("emitida_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parametros_remuneracion" ADD CONSTRAINT "parametros_remuneracion_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parametros_remuneracion" ADD CONSTRAINT "parametros_remuneracion_actualizado_por_usuarios_id_fk" FOREIGN KEY ("actualizado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "liquidaciones_trabajador_periodo_uq" ON "liquidaciones" USING btree ("empresa_id","trabajador_id","periodo") WHERE "liquidaciones"."estado" <> 'anulada';--> statement-breakpoint
CREATE INDEX "liquidaciones_periodo_idx" ON "liquidaciones" USING btree ("empresa_id","periodo");--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_remuneraciones_cuentas_id_fk" FOREIGN KEY ("cuenta_remuneraciones") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_leyes_sociales_cuentas_id_fk" FOREIGN KEY ("cuenta_leyes_sociales") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_remuneraciones_por_pagar_cuentas_id_fk" FOREIGN KEY ("cuenta_remuneraciones_por_pagar") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_leyes_sociales_por_pagar_cuentas_id_fk" FOREIGN KEY ("cuenta_leyes_sociales_por_pagar") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_impuesto_unico_cuentas_id_fk" FOREIGN KEY ("cuenta_impuesto_unico") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracion_contable" ADD CONSTRAINT "configuracion_contable_cuenta_anticipos_remuneraciones_cuentas_id_fk" FOREIGN KEY ("cuenta_anticipos_remuneraciones") REFERENCES "public"."cuentas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Empresas que ya tenían el plan base: agrega la cuenta de anticipos de remuneraciones.
INSERT INTO "cuentas" ("empresa_id", "codigo", "nombre", "tipo", "imputable")
SELECT g."empresa_id", '1.1.09', 'Anticipo de remuneraciones', 'activo', true
FROM "cuentas" g
WHERE g."codigo" = '1.1' AND g."imputable" = false
  AND NOT EXISTS (SELECT 1 FROM "cuentas" c WHERE c."empresa_id" = g."empresa_id" AND c."codigo" = '1.1.09');--> statement-breakpoint
-- Configuraciones ya guardadas: sugiere las cuentas nuevas por su código del plan base.
UPDATE "configuracion_contable" cc SET
  "cuenta_remuneraciones" = (SELECT id FROM "cuentas" c WHERE c."empresa_id" = cc."empresa_id" AND c."codigo" = '4.1.02' AND c."imputable" AND c."activa"),
  "cuenta_leyes_sociales" = (SELECT id FROM "cuentas" c WHERE c."empresa_id" = cc."empresa_id" AND c."codigo" = '4.1.03' AND c."imputable" AND c."activa"),
  "cuenta_remuneraciones_por_pagar" = (SELECT id FROM "cuentas" c WHERE c."empresa_id" = cc."empresa_id" AND c."codigo" = '2.1.03' AND c."imputable" AND c."activa"),
  "cuenta_leyes_sociales_por_pagar" = (SELECT id FROM "cuentas" c WHERE c."empresa_id" = cc."empresa_id" AND c."codigo" = '2.1.04' AND c."imputable" AND c."activa"),
  "cuenta_impuesto_unico" = (SELECT id FROM "cuentas" c WHERE c."empresa_id" = cc."empresa_id" AND c."codigo" = '2.1.05' AND c."imputable" AND c."activa"),
  "cuenta_anticipos_remuneraciones" = (SELECT id FROM "cuentas" c WHERE c."empresa_id" = cc."empresa_id" AND c."codigo" = '1.1.09' AND c."imputable" AND c."activa");
