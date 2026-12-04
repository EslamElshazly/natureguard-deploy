CREATE TABLE "app"."event_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"uploader_id" uuid NOT NULL,
	"path" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_media_status_check" CHECK (status in ('active', 'removed')),
	CONSTRAINT "event_media_size_check" CHECK ("app"."event_media"."size_bytes" between 1 and 10485760)
);
--> statement-breakpoint
CREATE TABLE "app"."media_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"path" text NOT NULL,
	"content_type" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_uploads_status_check" CHECK (status in ('pending', 'completed')),
	CONSTRAINT "media_uploads_type_check" CHECK (content_type in ('image/jpeg', 'image/png', 'image/webp'))
);
--> statement-breakpoint
CREATE TABLE "app"."reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"participation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"rating" integer NOT NULL,
	"body" text NOT NULL,
	"is_hidden" boolean DEFAULT false NOT NULL,
	"hidden_by" uuid,
	"hidden_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_rating_check" CHECK ("app"."reviews"."rating" between 1 and 5),
	CONSTRAINT "reviews_body_check" CHECK (char_length("app"."reviews"."body") between 3 and 2000)
);
--> statement-breakpoint
ALTER TABLE "app"."event_media" ADD CONSTRAINT "event_media_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "app"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."event_media" ADD CONSTRAINT "event_media_uploader_id_profiles_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."event_media" ADD CONSTRAINT "event_media_removed_by_profiles_id_fk" FOREIGN KEY ("removed_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."media_uploads" ADD CONSTRAINT "media_uploads_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "app"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."media_uploads" ADD CONSTRAINT "media_uploads_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviews" ADD CONSTRAINT "reviews_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviews" ADD CONSTRAINT "reviews_hidden_by_profiles_id_fk" FOREIGN KEY ("hidden_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviews" ADD CONSTRAINT "reviews_participation_fk" FOREIGN KEY ("participation_id","event_id") REFERENCES "app"."participations"("id","event_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_media_path_key" ON "app"."event_media" USING btree ("path");--> statement-breakpoint
CREATE INDEX "event_media_event_idx" ON "app"."event_media" USING btree ("event_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "media_uploads_path_key" ON "app"."media_uploads" USING btree ("path");--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_participation_key" ON "app"."reviews" USING btree ("participation_id");--> statement-breakpoint
CREATE INDEX "reviews_event_idx" ON "app"."reviews" USING btree ("event_id","is_hidden");