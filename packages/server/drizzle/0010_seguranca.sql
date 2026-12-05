CREATE TABLE "acessos_gravacoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gravacao_id" uuid NOT NULL,
	"ip" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auditoria_seguranca" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"canal" text NOT NULL,
	"status" integer,
	"codigo" text NOT NULL,
	"usuario_id" uuid,
	"usuario_nome" text,
	"ip" text,
	"metodo" text,
	"caminho" text,
	"user_agent" text,
	"detalhes" text,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auditoria_seguranca_canal_check" CHECK ("auditoria_seguranca"."canal" in ('http', 'socket'))
);
--> statement-breakpoint
ALTER TABLE "acessos_gravacoes" ADD CONSTRAINT "acessos_gravacoes_gravacao_id_gravacoes_id_fk" FOREIGN KEY ("gravacao_id") REFERENCES "public"."gravacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditoria_seguranca" ADD CONSTRAINT "auditoria_seguranca_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "acessos_gravacoes_gravacao_ip_criado_idx" ON "acessos_gravacoes" USING btree ("gravacao_id","ip","criado_em");--> statement-breakpoint
CREATE INDEX "auditoria_seguranca_criado_idx" ON "auditoria_seguranca" USING btree ("criado_em");