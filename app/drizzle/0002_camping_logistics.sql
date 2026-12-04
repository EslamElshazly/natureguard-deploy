-- Moved to the top by hand: the composite foreign keys below need this constraint to exist first.
ALTER TABLE "app"."participations" ADD CONSTRAINT "participations_id_event_key" UNIQUE("id","event_id");--> statement-breakpoint
CREATE TABLE "app"."car_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"car_id" uuid NOT NULL,
	"participation_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"assigned_by" uuid,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "car_assignments_status_check" CHECK (status in ('active', 'removed'))
);
--> statement-breakpoint
CREATE TABLE "app"."event_cars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"driver_participation_id" uuid NOT NULL,
	"driver_user_id" uuid NOT NULL,
	"seats" integer NOT NULL,
	"vehicle_description" text,
	"plate" text,
	"notes" text,
	"status" text DEFAULT 'active' NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_cars_id_event_key" UNIQUE("id","event_id"),
	CONSTRAINT "event_cars_seats_check" CHECK ("app"."event_cars"."seats" between 1 and 8),
	CONSTRAINT "event_cars_status_check" CHECK (status in ('active', 'removed'))
);
--> statement-breakpoint
CREATE TABLE "app"."event_meals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"estimated_cost_kurus" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_meals_id_event_key" UNIQUE("id","event_id"),
	CONSTRAINT "event_meals_cost_check" CHECK ("app"."event_meals"."estimated_cost_kurus" is null or "app"."event_meals"."estimated_cost_kurus" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."participation_meals" (
	"participation_id" uuid NOT NULL,
	"meal_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "participation_meals_pk" PRIMARY KEY("participation_id","meal_id")
);
--> statement-breakpoint
ALTER TABLE "app"."car_assignments" ADD CONSTRAINT "car_assignments_assigned_by_profiles_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "app"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."car_assignments" ADD CONSTRAINT "car_assignments_car_fk" FOREIGN KEY ("car_id","event_id") REFERENCES "app"."event_cars"("id","event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."car_assignments" ADD CONSTRAINT "car_assignments_participation_fk" FOREIGN KEY ("participation_id","event_id") REFERENCES "app"."participations"("id","event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."event_cars" ADD CONSTRAINT "event_cars_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "app"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."event_cars" ADD CONSTRAINT "event_cars_driver_user_id_profiles_id_fk" FOREIGN KEY ("driver_user_id") REFERENCES "app"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."event_cars" ADD CONSTRAINT "event_cars_driver_participation_fk" FOREIGN KEY ("driver_participation_id","event_id") REFERENCES "app"."participations"("id","event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."event_meals" ADD CONSTRAINT "event_meals_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "app"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."participation_meals" ADD CONSTRAINT "participation_meals_participation_fk" FOREIGN KEY ("participation_id","event_id") REFERENCES "app"."participations"("id","event_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."participation_meals" ADD CONSTRAINT "participation_meals_meal_fk" FOREIGN KEY ("meal_id","event_id") REFERENCES "app"."event_meals"("id","event_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "car_assignments_active_passenger_key" ON "app"."car_assignments" USING btree ("participation_id") WHERE status = 'active';--> statement-breakpoint
CREATE INDEX "car_assignments_car_idx" ON "app"."car_assignments" USING btree ("car_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_cars_active_driver_key" ON "app"."event_cars" USING btree ("driver_participation_id") WHERE status = 'active';--> statement-breakpoint
CREATE INDEX "event_cars_event_idx" ON "app"."event_cars" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_meals_event_idx" ON "app"."event_meals" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "participation_meals_meal_idx" ON "app"."participation_meals" USING btree ("meal_id");--> statement-breakpoint
CREATE TRIGGER event_cars_touch BEFORE UPDATE ON app.event_cars FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();--> statement-breakpoint
CREATE TRIGGER event_meals_touch BEFORE UPDATE ON app.event_meals FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();