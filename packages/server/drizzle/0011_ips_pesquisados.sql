CREATE TABLE "ips_pesquisados" (
	"ip" text PRIMARY KEY NOT NULL,
	"situacao" text NOT NULL,
	"consulta_id" uuid,
	"solicitado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"concluido_em" timestamp with time zone,
	"cidade" text,
	"pais" text,
	"latitude" double precision,
	"longitude" double precision,
	"pesquisa_ip" jsonb,
	CONSTRAINT "ips_pesquisados_situacao_check" CHECK ("ips_pesquisados"."situacao" in ('pendente', 'concluida'))
);
--> statement-breakpoint
CREATE INDEX "ips_pesquisados_consulta_idx" ON "ips_pesquisados" USING btree ("consulta_id");