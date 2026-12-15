CREATE TYPE "public"."tipo_cuenta" AS ENUM('activo', 'pasivo', 'patrimonio', 'perdida', 'ganancia');--> statement-breakpoint
CREATE TYPE "public"."tipo_producto" AS ENUM('producto', 'servicio');--> statement-breakpoint
CREATE TABLE "cuentas" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"codigo" varchar(30) NOT NULL,
	"nombre" varchar(150) NOT NULL,
	"tipo" "tipo_cuenta" NOT NULL,
	"imputable" boolean DEFAULT true NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "productos" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"codigo" varchar(40) NOT NULL,
	"nombre" varchar(200) NOT NULL,
	"tipo" "tipo_producto" DEFAULT 'producto' NOT NULL,
	"unidad" varchar(20) DEFAULT 'UN' NOT NULL,
	"precio_neto" bigint DEFAULT 0 NOT NULL,
	"exento" boolean DEFAULT false NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "terceros" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"rut" varchar(12) NOT NULL,
	"razon_social" varchar(200) NOT NULL,
	"giro" varchar(200),
	"direccion" varchar(200),
	"comuna" varchar(100),
	"ciudad" varchar(100),
	"email" varchar(200),
	"telefono" varchar(30),
	"es_cliente" boolean DEFAULT false NOT NULL,
	"es_proveedor" boolean DEFAULT false NOT NULL,
	"plazo_pago_dias" integer DEFAULT 0 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cuentas" ADD CONSTRAINT "cuentas_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terceros" ADD CONSTRAINT "terceros_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cuentas_empresa_codigo_uq" ON "cuentas" USING btree ("empresa_id","codigo");--> statement-breakpoint
CREATE UNIQUE INDEX "productos_empresa_codigo_uq" ON "productos" USING btree ("empresa_id","codigo");--> statement-breakpoint
CREATE UNIQUE INDEX "terceros_empresa_rut_uq" ON "terceros" USING btree ("empresa_id","rut");