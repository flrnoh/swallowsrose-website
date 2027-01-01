ALTER TABLE "user" ADD COLUMN "shares_fee" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "user" SET "shares_fee" = true WHERE split_part("name", ' ', 1) IN ('Dominik', 'Korbinian', 'Fabian', 'Martin', 'Michael');
