CREATE TABLE "cleanup_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "connection_id" uuid NOT NULL,
  "requested_by_user_id" text NOT NULL,
  "status" "run_status" DEFAULT 'queued' NOT NULL,
  "idempotency_key" text NOT NULL,
  "queue_job_id" text,
  "metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "error_code" text,
  "error_message" text,
  "requested_at" timestamptz DEFAULT now() NOT NULL,
  "started_at" timestamptz,
  "finished_at" timestamptz,
  CONSTRAINT "cleanup_runs_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cleanup_runs_idempotency_uq" UNIQUE ("tenant_id", "idempotency_key"),
  CONSTRAINT "cleanup_runs_requester_fk" FOREIGN KEY ("tenant_id", "requested_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "cleanup_runs_retry_count_ck" CHECK ("retry_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX "cleanup_runs_status_idx" ON "cleanup_runs" ("tenant_id", "status", "requested_at");
