CREATE TYPE "public"."estado_contrato" AS ENUM('borrador', 'vigente', 'terminado');--> statement-breakpoint
CREATE TYPE "public"."estado_trabajador" AS ENUM('activo', 'desvinculado');--> statement-breakpoint
CREATE TYPE "public"."estado_vacacion" AS ENUM('solicitada', 'aprobada', 'rechazada', 'anulada');--> statement-breakpoint
CREATE TYPE "public"."gratificacion" AS ENUM('art50', 'art47', 'sin');--> statement-breakpoint
CREATE TYPE "public"."tipo_contrato" AS ENUM('indefinido', 'plazo_fijo', 'obra_faena');--> statement-breakpoint
ALTER TYPE "public"."rol" ADD VALUE 'rrhh';--> statement-breakpoint
ALTER TYPE "public"."rol" ADD VALUE 'trabajador';--> statement-breakpoint
CREATE TABLE "contratos" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"trabajador_id" integer NOT NULL,
	"tipo" "tipo_contrato" NOT NULL,
	"estado" "estado_contrato" DEFAULT 'borrador' NOT NULL,
	"fecha_inicio" date NOT NULL,
	"fecha_termino" date,
	"cargo" varchar(120) NOT NULL,
	"funciones" varchar(2000) NOT NULL,
	"lugar_trabajo" varchar(200) NOT NULL,
	"jornada_horas" numeric(4, 1) NOT NULL,
	"distribucion_jornada" varchar(300) NOT NULL,
	"sueldo_base" bigint NOT NULL,
	"gratificacion" "gratificacion" NOT NULL,
	"colacion" bigint DEFAULT 0 NOT NULL,
	"movilizacion" bigint DEFAULT 0 NOT NULL,
	"otras_clausulas" varchar(4000),
	"documento_firmado_id" integer,
	"creado_por" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trabajadores" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"rut" varchar(12) NOT NULL,
	"nombres" varchar(120) NOT NULL,
	"apellido_paterno" varchar(80) NOT NULL,
	"apellido_materno" varchar(80),
	"fecha_nacimiento" date,
	"sexo" varchar(1),
	"nacionalidad" varchar(60) DEFAULT 'Chilena' NOT NULL,
	"estado_civil" varchar(30),
	"direccion" varchar(200),
	"comuna" varchar(100),
	"ciudad" varchar(100),
	"telefono" varchar(30),
	"email" varchar(200),
	"cargo" varchar(120),
	"area" varchar(120),
	"fecha_ingreso" date NOT NULL,
	"afp" varchar(20),
	"salud" varchar(10) DEFAULT 'fonasa' NOT NULL,
	"isapre" varchar(80),
	"banco" varchar(80),
	"tipo_cuenta_banco" varchar(20),
	"numero_cuenta_banco" varchar(30),
	"contacto_emergencia" varchar(120),
	"telefono_emergencia" varchar(30),
	"vacaciones_ajuste" numeric(6, 2) DEFAULT 0 NOT NULL,
	"vacaciones_ajuste_nota" varchar(200),
	"estado" "estado_trabajador" DEFAULT 'activo' NOT NULL,
	"fecha_termino" date,
	"motivo_termino" varchar(200),
	"usuario_id" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vacaciones" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"trabajador_id" integer NOT NULL,
	"desde" date NOT NULL,
	"hasta" date NOT NULL,
	"dias" numeric(6, 2) NOT NULL,
	"estado" "estado_vacacion" DEFAULT 'solicitada' NOT NULL,
	"comentario" varchar(500),
	"motivo_resolucion" varchar(300),
	"solicitada_por" integer,
	"solicitada_en" timestamp with time zone DEFAULT now() NOT NULL,
	"resuelta_por" integer,
	"resuelta_en" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_trabajador_id_trabajadores_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "public"."trabajadores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_documento_firmado_id_documentos_id_fk" FOREIGN KEY ("documento_firmado_id") REFERENCES "public"."documentos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trabajadores" ADD CONSTRAINT "trabajadores_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trabajadores" ADD CONSTRAINT "trabajadores_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vacaciones" ADD CONSTRAINT "vacaciones_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vacaciones" ADD CONSTRAINT "vacaciones_trabajador_id_trabajadores_id_fk" FOREIGN KEY ("trabajador_id") REFERENCES "public"."trabajadores"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vacaciones" ADD CONSTRAINT "vacaciones_solicitada_por_usuarios_id_fk" FOREIGN KEY ("solicitada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vacaciones" ADD CONSTRAINT "vacaciones_resuelta_por_usuarios_id_fk" FOREIGN KEY ("resuelta_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contratos_trabajador_idx" ON "contratos" USING btree ("empresa_id","trabajador_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trabajadores_empresa_rut_uq" ON "trabajadores" USING btree ("empresa_id","rut");--> statement-breakpoint
CREATE UNIQUE INDEX "trabajadores_empresa_usuario_uq" ON "trabajadores" USING btree ("empresa_id","usuario_id");--> statement-breakpoint
CREATE INDEX "vacaciones_trabajador_idx" ON "vacaciones" USING btree ("empresa_id","trabajador_id","desde");