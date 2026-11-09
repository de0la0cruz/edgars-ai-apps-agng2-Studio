ALTER TABLE "retrieval_run_sources" DROP CONSTRAINT "retrieval_run_sources_run_fk";
--> statement-breakpoint
ALTER TABLE "retrieval_run_sources" ADD CONSTRAINT "retrieval_run_sources_run_fk" FOREIGN KEY ("tenant_id", "retrieval_run_id") REFERENCES "retrieval_runs"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "synthesis_sources" DROP CONSTRAINT "synthesis_sources_run_fk";
--> statement-breakpoint
ALTER TABLE "synthesis_sources" ADD CONSTRAINT "synthesis_sources_run_fk" FOREIGN KEY ("tenant_id", "synthesis_run_id") REFERENCES "synthesis_runs"("tenant_id", "id") ON DELETE CASCADE;
