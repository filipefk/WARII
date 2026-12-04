CREATE TABLE "gravacoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partida_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"seq_inicio" integer NOT NULL,
	"seq_fim" integer,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"encerrada_em" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "gravacoes" ADD CONSTRAINT "gravacoes_partida_id_partidas_id_fk" FOREIGN KEY ("partida_id") REFERENCES "public"."partidas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gravacoes" ADD CONSTRAINT "gravacoes_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gravacoes_partida_id_idx" ON "gravacoes" USING btree ("partida_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gravacoes_ativa_unq" ON "gravacoes" USING btree ("partida_id") WHERE "gravacoes"."seq_fim" is null;