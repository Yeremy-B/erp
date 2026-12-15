CREATE TABLE "cobros_venta" (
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
ALTER TABLE "cobros_venta" ADD CONSTRAINT "cobros_venta_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobros_venta" ADD CONSTRAINT "cobros_venta_documento_id_documentos_venta_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos_venta"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobros_venta" ADD CONSTRAINT "cobros_venta_creado_por_usuarios_id_fk" FOREIGN KEY ("creado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cobros_venta_documento_idx" ON "cobros_venta" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "cobros_venta_fecha_idx" ON "cobros_venta" USING btree ("empresa_id","fecha");