ALTER TABLE "projects" DROP CONSTRAINT "projects_code_unique";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_code_in_use" ON "projects" USING btree ("code") WHERE "projects"."deleted_at" is null;