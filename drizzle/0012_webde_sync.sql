CREATE TABLE "mail_bounce" (
	"id" text PRIMARY KEY NOT NULL,
	"received_at" timestamp NOT NULL,
	"recipient" text,
	"reason" text,
	"original_from" text,
	"original_subject" text,
	"rescued" boolean DEFAULT false NOT NULL,
	"dismissed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_sync" (
	"folder" text PRIMARY KEY NOT NULL,
	"uid_validity" text,
	"last_uid" integer DEFAULT 0 NOT NULL,
	"synced_at" timestamp DEFAULT now() NOT NULL,
	"last_error" text
);
