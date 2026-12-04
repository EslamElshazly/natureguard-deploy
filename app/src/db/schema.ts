// Drizzle schema for the "app" Postgres schema. The "app" schema is not exposed through
// Supabase's automatic REST API, so this data is reachable only through the backend.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const app = pgSchema("app");

export const roles = ["participant", "organizer", "admin"] as const;
export const accountStatuses = ["active", "suspended"] as const;
export const eventTypes = ["hiking", "camping"] as const;
export const eventStatuses = ["draft", "published", "completed", "cancelled"] as const;
export const difficulties = ["easy", "moderate", "hard"] as const;
export const participationStatuses = ["pending_payment", "confirmed", "attended", "cancelled"] as const;
export const paymentStatuses = [
  "pending",
  "succeeded",
  "failed",
  "cancelled",
  "refunded",
  "refund_required",
] as const;

export const CAPACITY_LIMIT = { hiking: 30, camping: 10 } as const;

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

const inList = (column: string, values: readonly string[]) =>
  sql.raw(`${column} in (${values.map((value) => `'${value}'`).join(", ")})`);

export const profiles = app.table(
  "profiles",
  {
    // Same id as auth.users. The foreign key to auth.users is added in a custom migration
    // because Drizzle does not manage the auth schema.
    id: uuid("id").primaryKey(),
    fullName: text("full_name").notNull().default(""),
    email: text("email").notNull(),
    phone: text("phone"),
    birthDate: date("birth_date", { mode: "string" }),
    role: text("role", { enum: roles }).notNull().default("participant"),
    status: text("status", { enum: accountStatuses }).notNull().default("active"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("profiles_phone_key").on(table.phone),
    index("profiles_email_idx").on(table.email),
    check("profiles_role_check", inList("role", roles)),
    check("profiles_status_check", inList("status", accountStatuses)),
  ],
);

export const events = app.table(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizerId: uuid("organizer_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    type: text("type", { enum: eventTypes }).notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    location: text("location").notNull(),
    meetingPoint: text("meeting_point").notNull(),
    distanceFromCenter: text("distance_from_center"),
    difficulty: text("difficulty", { enum: difficulties }).notNull().default("easy"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    capacity: integer("capacity").notNull(),
    feeKurus: integer("fee_kurus").notNull().default(0),
    currency: text("currency").notNull().default("TRY"),
    estimatedSharedCostKurus: integer("estimated_shared_cost_kurus"),
    whatsappLink: text("whatsapp_link"),
    coverImageUrl: text("cover_image_url"),
    status: text("status", { enum: eventStatuses }).notNull().default("draft"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("events_status_starts_idx").on(table.status, table.startsAt),
    index("events_organizer_idx").on(table.organizerId),
    check("events_type_check", inList("type", eventTypes)),
    check("events_status_check", inList("status", eventStatuses)),
    check("events_difficulty_check", inList("difficulty", difficulties)),
    check(
      "events_capacity_check",
      sql`${table.capacity} > 0 and ((${table.type} = 'hiking' and ${table.capacity} <= 30) or (${table.type} = 'camping' and ${table.capacity} <= 10))`,
    ),
    check("events_fee_check", sql`${table.feeKurus} >= 0`),
    check("events_shared_cost_check", sql`${table.estimatedSharedCostKurus} is null or ${table.estimatedSharedCostKurus} >= 0`),
    check("events_time_check", sql`${table.endsAt} > ${table.startsAt}`),
    check("events_currency_check", sql`${table.currency} = 'TRY'`),
  ],
);

export const eventTools = app.table(
  "event_tools",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamps.createdAt,
  },
  (table) => [uniqueIndex("event_tools_event_name_key").on(table.eventId, table.name)],
);

export const participations = app.table(
  "participations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    status: text("status", { enum: participationStatuses }).notNull(),
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    hasCar: boolean("has_car").notNull().default(false),
    needsSeat: boolean("needs_seat").notNull().default(false),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    attendedAt: timestamp("attended_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => profiles.id, { onDelete: "set null" }),
    cancelReason: text("cancel_reason"),
    ...timestamps,
  },
  (table) => [
    // At most one active booking per user and event.
    uniqueIndex("participations_active_key")
      .on(table.eventId, table.userId)
      .where(sql`status in ('pending_payment', 'confirmed', 'attended')`),
    // Lets cars, assignments and meal choices reference (participation, event) together,
    // so a row can never point at a booking from a different event.
    unique("participations_id_event_key").on(table.id, table.eventId),
    index("participations_event_status_idx").on(table.eventId, table.status),
    index("participations_user_idx").on(table.userId),
    check("participations_status_check", inList("status", participationStatuses)),
    check(
      "participations_hold_check",
      sql`(${table.status} = 'pending_payment') = (${table.holdExpiresAt} is not null)`,
    ),
  ],
);

export const payments = app.table(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    participationId: uuid("participation_id")
      .notNull()
      .references(() => participations.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    amountKurus: integer("amount_kurus").notNull(),
    currency: text("currency").notNull().default("TRY"),
    provider: text("provider").notNull(),
    providerRef: text("provider_ref"),
    status: text("status", { enum: paymentStatuses }).notNull().default("pending"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    // One open checkout per booking.
    uniqueIndex("payments_one_pending_key")
      .on(table.participationId)
      .where(sql`status = 'pending'`),
    index("payments_participation_idx").on(table.participationId),
    index("payments_status_idx").on(table.status),
    check("payments_status_check", inList("status", paymentStatuses)),
    check("payments_amount_check", sql`${table.amountKurus} > 0`),
  ],
);

// ---- Camping logistics ----

export const carStatuses = ["active", "removed"] as const;
export const MAX_CAR_SEATS = 8;

/** A car offered by a booked participant for one camping event. `seats` counts passengers only. */
export const eventCars = app.table(
  "event_cars",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    driverParticipationId: uuid("driver_participation_id").notNull(),
    driverUserId: uuid("driver_user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    seats: integer("seats").notNull(),
    vehicleDescription: text("vehicle_description"),
    plate: text("plate"),
    notes: text("notes"),
    status: text("status", { enum: carStatuses }).notNull().default("active"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    unique("event_cars_id_event_key").on(table.id, table.eventId),
    foreignKey({
      name: "event_cars_driver_participation_fk",
      columns: [table.driverParticipationId, table.eventId],
      foreignColumns: [participations.id, participations.eventId],
    }),
    // One active car per driver booking.
    uniqueIndex("event_cars_active_driver_key").on(table.driverParticipationId).where(sql`status = 'active'`),
    index("event_cars_event_idx").on(table.eventId),
    check("event_cars_seats_check", sql`${table.seats} between 1 and ${sql.raw(String(MAX_CAR_SEATS))}`),
    check("event_cars_status_check", inList("status", carStatuses)),
  ],
);

/** A passenger seat in a car. Removed rows are kept for history. */
export const carAssignments = app.table(
  "car_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull(),
    carId: uuid("car_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    status: text("status", { enum: carStatuses }).notNull().default("active"),
    assignedBy: uuid("assigned_by").references(() => profiles.id, { onDelete: "set null" }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    foreignKey({
      name: "car_assignments_car_fk",
      columns: [table.carId, table.eventId],
      foreignColumns: [eventCars.id, eventCars.eventId],
    }),
    foreignKey({
      name: "car_assignments_participation_fk",
      columns: [table.participationId, table.eventId],
      foreignColumns: [participations.id, participations.eventId],
    }),
    // A passenger holds at most one active seat per event.
    uniqueIndex("car_assignments_active_passenger_key").on(table.participationId).where(sql`status = 'active'`),
    index("car_assignments_car_idx").on(table.carId),
    check("car_assignments_status_check", inList("status", carStatuses)),
  ],
);

/** Meal options the organizer offers for a camping event. Deactivated instead of deleted once chosen. */
export const eventMeals = app.table(
  "event_meals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    estimatedCostKurus: integer("estimated_cost_kurus"),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (table) => [
    unique("event_meals_id_event_key").on(table.id, table.eventId),
    index("event_meals_event_idx").on(table.eventId),
    check("event_meals_cost_check", sql`${table.estimatedCostKurus} is null or ${table.estimatedCostKurus} >= 0`),
  ],
);

export const participationMeals = app.table(
  "participation_meals",
  {
    participationId: uuid("participation_id").notNull(),
    mealId: uuid("meal_id").notNull(),
    eventId: uuid("event_id").notNull(),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    primaryKey({ name: "participation_meals_pk", columns: [table.participationId, table.mealId] }),
    foreignKey({
      name: "participation_meals_participation_fk",
      columns: [table.participationId, table.eventId],
      foreignColumns: [participations.id, participations.eventId],
    }).onDelete("cascade"),
    foreignKey({
      name: "participation_meals_meal_fk",
      columns: [table.mealId, table.eventId],
      foreignColumns: [eventMeals.id, eventMeals.eventId],
    }),
    index("participation_meals_meal_idx").on(table.mealId),
  ],
);

// ---- Media and reviews ----

export const MEDIA_BUCKET = "event-media";
export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;
export const mediaContentTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export const uploadStatuses = ["pending", "completed"] as const;
export const mediaStatuses = ["active", "removed"] as const;

/**
 * Permission to upload one file. The backend picks the path; a storage policy only lets the
 * same user upload to a path with a pending, unexpired row here, and nothing can overwrite.
 */
export const mediaUploads = app.table(
  "media_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    contentType: text("content_type").notNull(),
    status: text("status", { enum: uploadStatuses }).notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    uniqueIndex("media_uploads_path_key").on(table.path),
    check("media_uploads_status_check", inList("status", uploadStatuses)),
    check("media_uploads_type_check", inList("content_type", mediaContentTypes)),
  ],
);

export const eventMedia = app.table(
  "event_media",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    uploaderId: uuid("uploader_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    status: text("status", { enum: mediaStatuses }).notNull().default("active"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: uuid("removed_by").references(() => profiles.id, { onDelete: "set null" }),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    uniqueIndex("event_media_path_key").on(table.path),
    index("event_media_event_idx").on(table.eventId, table.status),
    check("event_media_status_check", inList("status", mediaStatuses)),
    check("event_media_size_check", sql`${table.sizeBytes} between 1 and ${sql.raw(String(MEDIA_MAX_BYTES))}`),
  ],
);

/** One review per attended participant per completed event. Never edited; admins can hide. */
export const reviews = app.table(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull(),
    participationId: uuid("participation_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(),
    body: text("body").notNull(),
    isHidden: boolean("is_hidden").notNull().default(false),
    hiddenBy: uuid("hidden_by").references(() => profiles.id, { onDelete: "set null" }),
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    foreignKey({
      name: "reviews_participation_fk",
      columns: [table.participationId, table.eventId],
      foreignColumns: [participations.id, participations.eventId],
    }).onDelete("cascade"),
    uniqueIndex("reviews_participation_key").on(table.participationId),
    index("reviews_event_idx").on(table.eventId, table.isHidden),
    check("reviews_rating_check", sql`${table.rating} between 1 and 5`),
    check("reviews_body_check", sql`char_length(${table.body}) between 3 and 2000`),
  ],
);

export type EventMedia = typeof eventMedia.$inferSelect;
export type Review = typeof reviews.$inferSelect;

export type EventCar = typeof eventCars.$inferSelect;
export type CarAssignment = typeof carAssignments.$inferSelect;
export type EventMeal = typeof eventMeals.$inferSelect;

export type Profile = typeof profiles.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type Participation = typeof participations.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type Role = (typeof roles)[number];
