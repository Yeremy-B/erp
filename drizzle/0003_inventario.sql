CREATE TYPE "public"."tipo_movimiento" AS ENUM('inventario_inicial', 'entrada', 'salida', 'traspaso_salida', 'traspaso_entrada', 'venta', 'devolucion_venta');--> statement-breakpoint
CREATE TABLE "bodegas" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"codigo" varchar(20) NOT NULL,
	"nombre" varchar(120) NOT NULL,
	"direccion" varchar(200),
	"activa" boolean DEFAULT true NOT NULL,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "costos_producto" (
	"producto_id" integer PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"cantidad" numeric(14, 3) DEFAULT 0 NOT NULL,
	"valor" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "existencias" (
	"empresa_id" integer NOT NULL,
	"bodega_id" integer NOT NULL,
	"producto_id" integer NOT NULL,
	"cantidad" numeric(14, 3) DEFAULT 0 NOT NULL,
	CONSTRAINT "existencias_bodega_id_producto_id_pk" PRIMARY KEY("bodega_id","producto_id")
);
--> statement-breakpoint
CREATE TABLE "movimientos_inventario" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"fecha" date NOT NULL,
	"tipo" "tipo_movimiento" NOT NULL,
	"bodega_id" integer NOT NULL,
	"producto_id" integer NOT NULL,
	"cantidad" numeric(14, 3) NOT NULL,
	"costo" bigint NOT NULL,
	"documento_venta_id" integer,
	"nota" varchar(200),
	"creado_por" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "documentos_venta" ADD COLUMN "bodega_id" integer;--> statement-breakpoint
ALTER TABLE "bodegas" ADD CONSTRAINT "bodegas_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "costos_producto" ADD CONSTRAINT "costos_producto_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "costos_producto" ADD CONSTRAINT "costos_producto_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "existencias" ADD CONSTRAINT "existencias_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "existencias" ADD CONSTRAINT "existencias_bodega_id_bodegas_id_fk" FOREIGN KEY ("bodega_id") REFERENCES "public"."bodegas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "existencias" ADD CONSTRAINT "existencias_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_inventario" ADD CONSTRAINT "movimientos_inventario_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_inventario" ADD CONSTRAINT "movimientos_inventario_bodega_id_bodegas_id_fk" FOREIGN KEY ("bodega_id") REFERENCES "public"."bodegas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_inventario" ADD CONSTRAINT "movimientos_inventario_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_inventario" ADD CONSTRAINT "movimientos_inventario_documento_venta_id_documentos_venta_id_fk" FOREIGN KEY ("documento_venta_id") REFERENCES "public"."documentos_venta"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos_inventario" ADD CONSTRAINT "movimientos_inventario_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bodegas_empresa_codigo_uq" ON "bodegas" USING btree ("empresa_id","codigo");--> statement-breakpoint
CREATE INDEX "existencias_empresa_idx" ON "existencias" USING btree ("empresa_id","producto_id");--> statement-breakpoint
CREATE INDEX "movimientos_producto_idx" ON "movimientos_inventario" USING btree ("empresa_id","producto_id","fecha");--> statement-breakpoint
CREATE INDEX "movimientos_bodega_idx" ON "movimientos_inventario" USING btree ("empresa_id","bodega_id","fecha");--> statement-breakpoint
CREATE INDEX "movimientos_documento_venta_idx" ON "movimientos_inventario" USING btree ("documento_venta_id");--> statement-breakpoint
ALTER TABLE "documentos_venta" ADD CONSTRAINT "documentos_venta_bodega_id_bodegas_id_fk" FOREIGN KEY ("bodega_id") REFERENCES "public"."bodegas"("id") ON DELETE restrict ON UPDATE no action;