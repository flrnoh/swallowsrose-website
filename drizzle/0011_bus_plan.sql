CREATE TABLE "bus_plan" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"source" text,
	"requested" text,
	"available" text,
	"notes" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "bus_plan_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
ALTER TABLE "bus_plan" ADD CONSTRAINT "bus_plan_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;