CREATE SCHEMA "app";
--> statement-breakpoint
CREATE TABLE "app"."event_tools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organizer_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"location" text NOT NULL,
	"meeting_point" text NOT NULL,
	"distance_from_center" text,
	"difficulty" text DEFAULT 'easy' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"capacity" integer NOT NULL,
	"fee_kurus" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'TRY' NOT NULL,
	"estimated_shared_cost_kurus" integer,
	"whatsapp_link" text,
	"cover_image_url" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_type_check" CHECK (type in ('hiking', 'camping')),
	CONSTRAINT "events_status_check" CHECK (status in ('draft', 'published', 'completed', 'cancelled')),
	CONSTRAINT "events_difficulty_check" CHECK (difficulty in ('easy', 'moderate', 'hard')),
	CONSTRAINT "events_capacity_check" CHECK ("app"."events"."capacity" > 0 and (("app"."events"."type" = 'hiking' and "app"."events"."capacity" <= 30) or ("app"."events"."type" = 'camping' and "app"."events"."capacity" <= 10))),
	CONSTRAINT "events_fee_check" CHECK ("app"."events"."fee_kurus" >= 0),
	CONSTRAINT "events_shared_cost_check" CHECK ("app"."events"."estimated_shared_cost_kurus" is null or "app"."events"."estimated_shared_cost_kurus" >= 0),
	CONSTRAINT "events_time_check" CHECK ("app"."events"."ends_at" > "app"."events"."starts_at"),
	CONSTRAINT "events_currency_check" CHECK ("app"."events"."currency" = 'TRY')
);
--> statement-breakpoint
CREATE TABLE "app"."participations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"has_car" boolean DEFAULT false NOT NULL,
	"needs_seat" boolean DEFAULT false NOT NULL,
	"confirmed_at" timestamp with time zone,
	"attended_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "participations_status_check" CHECK (status in ('pending_payment', 'confirmed', 'attended', 'cancelled')),
	CONSTRAINT "participations_hold_check" CHECK (("app"."participations"."status" = 'pending_payment') = ("app"."participations"."hold_expires_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "app"."payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"participation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"amount_kurus" integer NOT NULL,
	"currency" text DEFAULT 'TRY' NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"completed_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_status_check" CHECK (status in ('pending', 'succeeded', 'failed', 'cancelled', 'refunded', 'refund_required')),
	CONSTRAINT "payments_amount_check" CHECK ("app"."payments"."amount_kurus" > 0)
);
--> statement-breakpoint
CREATE TABLE "app"."profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"full_name" text DEFAULT '' NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"birth_date" date,
	"role" text DEFAULT 'participant' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profiles_role_check" CHECK (role in ('participant', 'organizer', 'admin')),
	CONSTRAINT "profiles_status_check" CHECK (status in ('active', 'suspended'))
);
--> statement-breakpoint
ALTER TABLE "app"."event_tools" ADD CONSTRAINT "event_tools_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "app"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."events" ADD CONSTRAINT "events_organizer_id_profiles_id_fk" FOREIGN KEY ("organizer_id") REFERENCES "app"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."participations" ADD CONSTRAINT "participations_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "app"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."participations" ADD CONSTRAINT "participations_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."participations" ADD CONSTRAINT "participations_cancelled_by_profiles_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payments" ADD CONSTRAINT "payments_participation_id_participations_id_fk" FOREIGN KEY ("participation_id") REFERENCES "app"."participations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payments" ADD CONSTRAINT "payments_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payments" ADD CONSTRAINT "payments_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "app"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_tools_event_name_key" ON "app"."event_tools" USING btree ("event_id","name");--> statement-breakpoint
CREATE INDEX "events_status_starts_idx" ON "app"."events" USING btree ("status","starts_at");--> statement-breakpoint
CREATE INDEX "events_organizer_idx" ON "app"."events" USING btree ("organizer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "participations_active_key" ON "app"."participations" USING btree ("event_id","user_id") WHERE status in ('pending_payment', 'confirmed', 'attended');--> statement-breakpoint
CREATE INDEX "participations_event_status_idx" ON "app"."participations" USING btree ("event_id","status");--> statement-breakpoint
CREATE INDEX "participations_user_idx" ON "app"."participations" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_one_pending_key" ON "app"."payments" USING btree ("participation_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "payments_participation_idx" ON "app"."payments" USING btree ("participation_id");--> statement-breakpoint
CREATE INDEX "payments_status_idx" ON "app"."payments" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_phone_key" ON "app"."profiles" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "profiles_email_idx" ON "app"."profiles" USING btree ("email");