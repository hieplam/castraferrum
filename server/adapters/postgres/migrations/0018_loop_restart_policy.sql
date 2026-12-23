ALTER TABLE "loop_probes" DROP CONSTRAINT "loop_probes_restart_policy";--> statement-breakpoint
ALTER TABLE "loops" ADD COLUMN "restart_policy" text DEFAULT 'stop' NOT NULL;--> statement-breakpoint
UPDATE "loops" SET "restart_policy" = p."restart_policy" FROM "loop_probes" p WHERE p."loop_id" = "loops"."id";--> statement-breakpoint
ALTER TABLE "loop_probes" DROP COLUMN "restart_policy";--> statement-breakpoint
ALTER TABLE "loops" ADD CONSTRAINT "loops_restart_policy" CHECK ("loops"."restart_policy" IN ('stop','resume'));