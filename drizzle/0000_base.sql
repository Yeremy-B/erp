CREATE TYPE "public"."rol" AS ENUM('administrador', 'ventas', 'contabilidad');--> statement-breakpoint
CREATE TABLE "auditoria" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer,
	"usuario_id" integer,
	"accion" varchar(60) NOT NULL,
	"entidad" varchar(60) NOT NULL,
	"entidad_id" varchar(60),
	"detalle" jsonb,
	"fecha" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documentos" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"nombre" varchar(255) NOT NULL,
	"tipo_mime" varchar(120) NOT NULL,
	"tamano" integer NOT NULL,
	"categoria" varchar(40) DEFAULT 'general' NOT NULL,
	"entidad" varchar(60),
	"entidad_id" varchar(60),
	"descripcion" varchar(500),
	"subido_por" integer,
	"subido_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documentos_contenido" (
	"documento_id" integer PRIMARY KEY NOT NULL,
	"contenido" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "empresas" (
	"id" serial PRIMARY KEY NOT NULL,
	"rut" varchar(12) NOT NULL,
	"razon_social" varchar(200) NOT NULL,
	"giro" varchar(200) NOT NULL,
	"direccion" varchar(200) NOT NULL,
	"comuna" varchar(100) NOT NULL,
	"ciudad" varchar(100) NOT NULL,
	"email" varchar(200),
	"telefono" varchar(30),
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "empresas_rut_unique" UNIQUE("rut")
);
--> statement-breakpoint
CREATE TABLE "usuario_empresa" (
	"usuario_id" integer NOT NULL,
	"empresa_id" integer NOT NULL,
	"rol" "rol" NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usuario_empresa_usuario_id_empresa_id_pk" PRIMARY KEY("usuario_id","empresa_id")
);
--> statement-breakpoint
CREATE TABLE "usuarios" (
	"id" serial PRIMARY KEY NOT NULL,
	"nombre" varchar(120) NOT NULL,
	"email" varchar(200) NOT NULL,
	"password_hash" text NOT NULL,
	"debe_cambiar_password" boolean DEFAULT false NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usuarios_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos" ADD CONSTRAINT "documentos_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos" ADD CONSTRAINT "documentos_subido_por_usuarios_id_fk" FOREIGN KEY ("subido_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos_contenido" ADD CONSTRAINT "documentos_contenido_documento_id_documentos_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_empresa" ADD CONSTRAINT "usuario_empresa_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_empresa" ADD CONSTRAINT "usuario_empresa_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auditoria_empresa_fecha_idx" ON "auditoria" USING btree ("empresa_id","fecha");--> statement-breakpoint
CREATE INDEX "documentos_empresa_idx" ON "documentos" USING btree ("empresa_id","subido_en");--> statement-breakpoint
CREATE INDEX "documentos_entidad_idx" ON "documentos" USING btree ("empresa_id","entidad","entidad_id");--> statement-breakpoint
CREATE INDEX "usuario_empresa_empresa_idx" ON "usuario_empresa" USING btree ("empresa_id");