ALTER TABLE "event" ADD COLUMN "gcal_id" text;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_gcal_id_unique" UNIQUE("gcal_id");