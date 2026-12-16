CREATE TABLE "revisiones_practica" (
	"id" serial PRIMARY KEY NOT NULL,
	"empresa_id" integer NOT NULL,
	"profesor_id" integer,
	"nota" numeric(2, 1),
	"comentario" text NOT NULL,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "empresas" ADD COLUMN "es_practica" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "empresas" ADD COLUMN "practica_de" integer;--> statement-breakpoint
ALTER TABLE "usuarios" ADD COLUMN "es_profesor" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "revisiones_practica" ADD CONSTRAINT "revisiones_practica_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revisiones_practica" ADD CONSTRAINT "revisiones_practica_profesor_id_usuarios_id_fk" FOREIGN KEY ("profesor_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "revisiones_practica_empresa_idx" ON "revisiones_practica" USING btree ("empresa_id","creada_en");--> statement-breakpoint
ALTER TABLE "empresas" ADD CONSTRAINT "empresas_practica_de_usuarios_id_fk" FOREIGN KEY ("practica_de") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;