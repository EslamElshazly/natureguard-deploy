import { and, asc, desc, eq, gt, gte, ilike, inArray, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "../../db/client.js";
import {
  eventTools,
  events,
  participations,
  profiles,
  type EventRow,
  type Participation,
  type Profile,
} from "../../db/schema.js";
import { AppError, forbidden, invalidState, notFound } from "../../shared/errors.js";
import { shareRoundedUp } from "../../shared/money.js";
import { istanbulDayRange } from "../../shared/time.js";
import { cancelParticipationInTx } from "../participations/participations.service.js";
import { countTakenSeats, lockEvent, takenSeatsByEvent } from "../participations/seats.js";
import type { z } from "zod";
import {
  capacityAndTimeIssues,
  type CreateEventInput,
  type eventResponse,
  type listEventsQuery,
  type myEventsQuery,
  type UpdateEventInput,
} from "./events.schemas.js";

type EventResponse = z.infer<typeof eventResponse>;

export function canManageEvent(user: Profile | undefined, event: Pick<EventRow, "organizerId">): boolean {
  return !!user && (user.role === "admin" || (user.role === "organizer" && event.organizerId === user.id));
}

const ACTIVE_STATUSES = ["pending_payment", "confirmed", "attended"] as const;

function takenSeatsSql(): SQL<number> {
  return sql<number>`(
    select count(*)::int from app.participations p
    where p.event_id = ${events.id}
      and (p.status in ('confirmed', 'attended')
        or (p.status = 'pending_payment' and p.hold_expires_at > clock_timestamp()))
  )`;
}

async function toolsByEvent(executor: DbOrTx, eventIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (eventIds.length === 0) return map;
  const rows = await executor
    .select({ eventId: eventTools.eventId, name: eventTools.name })
    .from(eventTools)
    .where(inArray(eventTools.eventId, eventIds))
    .orderBy(asc(eventTools.createdAt));
  for (const row of rows) map.set(row.eventId, [...(map.get(row.eventId) ?? []), row.name]);
  return map;
}

async function activeParticipantCount(executor: DbOrTx, eventId: string): Promise<number> {
  const [row] = await executor
    .select({ n: sql<number>`count(*)::int` })
    .from(participations)
    .where(and(eq(participations.eventId, eventId), inArray(participations.status, ["confirmed", "attended"])));
  return row?.n ?? 0;
}

function toEventResponse(
  event: EventRow,
  extra: {
    organizerName: string;
    tools: string[];
    taken: number;
    viewer?: Profile;
    myParticipation?: Participation | null;
    activeParticipants?: number;
  },
): EventResponse {
  const hasBooking = !!extra.myParticipation && extra.myParticipation.status !== "cancelled";
  const mayseeWhatsapp = canManageEvent(extra.viewer, event) || hasBooking;
  const sharedCost =
    event.type === "camping" && event.estimatedSharedCostKurus !== null
      ? {
          totalKurus: event.estimatedSharedCostKurus,
          perPersonKurus: shareRoundedUp(event.estimatedSharedCostKurus, extra.activeParticipants ?? extra.taken),
          isEstimate: true as const,
        }
      : null;
  return {
    id: event.id,
    type: event.type,
    title: event.title,
    description: event.description,
    location: event.location,
    meetingPoint: event.meetingPoint,
    distanceFromCenter: event.distanceFromCenter,
    difficulty: event.difficulty,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
    capacity: event.capacity,
    spotsLeft: Math.max(0, event.capacity - extra.taken),
    feeKurus: event.feeKurus,
    currency: "TRY",
    estimatedSharedCost: sharedCost,
    whatsappLink: mayseeWhatsapp ? event.whatsappLink : null,
    coverImageUrl: event.coverImageUrl,
    status: event.status,
    organizer: { id: event.organizerId, fullName: extra.organizerName },
    tools: extra.tools,
    publishedAt: event.publishedAt?.toISOString() ?? null,
    createdAt: event.createdAt.toISOString(),
    ...(extra.myParticipation !== undefined && {
      myParticipation: extra.myParticipation
        ? {
            id: extra.myParticipation.id,
            status: extra.myParticipation.status,
            holdExpiresAt: extra.myParticipation.holdExpiresAt?.toISOString() ?? null,
          }
        : null,
    }),
  };
}

export async function listPublicEvents(input: z.infer<typeof listEventsQuery>) {
  const taken = takenSeatsSql();
  const filters: SQL[] = [];

  if (input.when === "upcoming") {
    filters.push(eq(events.status, "published"), gt(events.startsAt, sql`now()`));
  } else if (input.when === "past") {
    filters.push(
      or(eq(events.status, "completed"), and(eq(events.status, "published"), lte(events.startsAt, sql`now()`)))!,
    );
  } else {
    filters.push(inArray(events.status, ["published", "completed"]));
  }
  if (input.type) filters.push(eq(events.type, input.type));
  if (input.q) {
    const pattern = `%${input.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    filters.push(or(ilike(events.title, pattern), ilike(events.location, pattern))!);
  }
  if (input.date) {
    const { start, end } = istanbulDayRange(input.date);
    filters.push(gte(events.startsAt, start), lt(events.startsAt, end));
  }
  if (input.tab === "free") filters.push(eq(events.feeKurus, 0));
  if (input.tab === "few_spots_left") {
    filters.push(sql`${events.capacity} - ${taken} between 1 and 5`);
  }

  const where = and(...filters);
  const order = input.when === "past" ? desc(events.startsAt) : asc(events.startsAt);

  const [rows, [totals]] = await Promise.all([
    db
      .select({ event: events, organizerName: profiles.fullName, taken })
      .from(events)
      .innerJoin(profiles, eq(profiles.id, events.organizerId))
      .where(where)
      .orderBy(order, asc(events.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    db.select({ total: sql<number>`count(*)::int` }).from(events).where(where),
  ]);

  const tools = await toolsByEvent(db, rows.map((row) => row.event.id));
  return {
    rows: rows.map((row) =>
      toEventResponse(row.event, { organizerName: row.organizerName, tools: tools.get(row.event.id) ?? [], taken: row.taken }),
    ),
    total: totals?.total ?? 0,
  };
}

export async function listMyEvents(user: Profile, input: z.infer<typeof myEventsQuery>) {
  const where = and(eq(events.organizerId, user.id), input.status ? eq(events.status, input.status) : undefined);
  const [rows, [totals]] = await Promise.all([
    db
      .select()
      .from(events)
      .where(where)
      .orderBy(desc(events.startsAt))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    db.select({ total: sql<number>`count(*)::int` }).from(events).where(where),
  ]);
  const ids = rows.map((row) => row.id);
  const [tools, taken] = await Promise.all([toolsByEvent(db, ids), takenSeatsByEvent(db, ids)]);
  return {
    rows: rows.map((event) =>
      toEventResponse(event, {
        organizerName: user.fullName,
        tools: tools.get(event.id) ?? [],
        taken: taken.get(event.id) ?? 0,
        viewer: user,
      }),
    ),
    total: totals?.total ?? 0,
  };
}

async function loadEventFor(viewer: Profile | undefined, id: string): Promise<EventRow> {
  const [event] = await db.select().from(events).where(eq(events.id, id)).limit(1);
  if (!event) throw notFound("Event");
  const publiclyVisible = event.status === "published" || event.status === "completed";
  if (!publiclyVisible && !canManageEvent(viewer, event)) throw notFound("Event");
  return event;
}

export async function getEvent(viewer: Profile | undefined, id: string): Promise<EventResponse> {
  const event = await loadEventFor(viewer, id);
  const [organizer] = await db.select({ fullName: profiles.fullName }).from(profiles).where(eq(profiles.id, event.organizerId));
  const [tools, taken, active] = await Promise.all([
    toolsByEvent(db, [event.id]),
    countTakenSeats(db, event.id, sql`clock_timestamp()`),
    activeParticipantCount(db, event.id),
  ]);
  let myParticipation: Participation | null | undefined;
  if (viewer) {
    const [mine] = await db
      .select()
      .from(participations)
      .where(
        and(
          eq(participations.eventId, event.id),
          eq(participations.userId, viewer.id),
          inArray(participations.status, [...ACTIVE_STATUSES]),
        ),
      )
      .limit(1);
    myParticipation = mine ?? null;
  }
  return toEventResponse(event, {
    organizerName: organizer?.fullName ?? "",
    tools: tools.get(event.id) ?? [],
    taken,
    viewer,
    myParticipation,
    activeParticipants: active,
  });
}

function dedupe(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function createEvent(user: Profile, input: CreateEventInput): Promise<EventResponse> {
  const { tools, ...fields } = input;
  const created = await db.transaction(async (tx) => {
    const [event] = await tx
      .insert(events)
      .values({ ...fields, organizerId: user.id, status: "draft" })
      .returning();
    if (!event) throw new AppError("INTERNAL_ERROR", "Event was not created");
    const names = dedupe(tools);
    if (names.length) await tx.insert(eventTools).values(names.map((name) => ({ eventId: event.id, name })));
    return event;
  });
  return getEvent(user, created.id);
}

export async function updateEvent(user: Profile, id: string, input: UpdateEventInput): Promise<EventResponse> {
  await db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, id);
    if (!canManageEvent(user, event)) throw forbidden();
    if (event.status !== "draft" && event.status !== "published") {
      throw invalidState(`A ${event.status} event cannot be edited`);
    }
    if (event.status === "published") {
      if (input.type && input.type !== event.type) throw invalidState("The type of a published event cannot change");
      if (event.startsAt <= dbNow) throw invalidState("An event that has started cannot be edited");
    }

    const merged = {
      type: input.type ?? event.type,
      capacity: input.capacity ?? event.capacity,
      startsAt: input.startsAt ?? event.startsAt,
      endsAt: input.endsAt ?? event.endsAt,
    };
    const issues = capacityAndTimeIssues(merged);
    if (issues.length) throw new AppError("VALIDATION_ERROR", "Request validation failed", issues);
    if (event.status === "published" && merged.startsAt <= dbNow) {
      throw new AppError("VALIDATION_ERROR", "A published event must start in the future");
    }

    const taken = await countTakenSeats(tx, event.id, dbNow);
    if (merged.capacity < taken) {
      throw invalidState(`Capacity cannot go below the ${taken} seats already taken`);
    }

    const { tools, ...fields } = input;
    await tx.update(events).set(fields).where(eq(events.id, event.id));
    if (tools) {
      await tx.delete(eventTools).where(eq(eventTools.eventId, event.id));
      const names = dedupe(tools);
      if (names.length) await tx.insert(eventTools).values(names.map((name) => ({ eventId: event.id, name })));
    }
  });
  return getEvent(user, id);
}

export async function deleteEvent(user: Profile, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { event } = await lockEvent(tx, id);
    if (!canManageEvent(user, event)) throw forbidden();
    if (event.status !== "draft") throw invalidState("Only draft events can be deleted");
    await tx.delete(events).where(eq(events.id, event.id));
  });
}

export async function publishEvent(user: Profile, id: string): Promise<EventResponse> {
  await db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, id);
    if (!canManageEvent(user, event)) throw forbidden();
    if (event.status !== "draft") throw invalidState("Only draft events can be published");
    if (event.startsAt <= dbNow) throw invalidState("The start time must be in the future to publish");
    await tx.update(events).set({ status: "published", publishedAt: dbNow }).where(eq(events.id, event.id));
  });
  return getEvent(user, id);
}

export async function completeEvent(user: Profile, id: string): Promise<EventResponse> {
  await db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, id);
    if (!canManageEvent(user, event)) throw forbidden();
    if (event.status !== "published") throw invalidState("Only published events can be completed");
    if (event.endsAt > dbNow) throw invalidState("An event can be completed only after it ends");
    // Holds that never turned into a payment are released.
    await tx
      .update(participations)
      .set({ status: "cancelled", holdExpiresAt: null, cancelledAt: dbNow, cancelReason: "event_completed" })
      .where(and(eq(participations.eventId, event.id), eq(participations.status, "pending_payment")));
    await tx.update(events).set({ status: "completed", completedAt: dbNow }).where(eq(events.id, event.id));
  });
  return getEvent(user, id);
}

export async function cancelEvent(user: Profile, id: string): Promise<{ event: EventResponse; cancelledBookings: number }> {
  const cancelledBookings = await db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, id);
    if (!canManageEvent(user, event)) throw forbidden();
    if (event.status !== "published") {
      throw invalidState(event.status === "draft" ? "Delete a draft instead of cancelling it" : `A ${event.status} event cannot be cancelled`);
    }
    const active = await tx
      .select()
      .from(participations)
      .where(and(eq(participations.eventId, event.id), inArray(participations.status, ["pending_payment", "confirmed"])))
      .orderBy(asc(participations.id))
      .for("update");
    for (const participation of active) {
      await cancelParticipationInTx(tx, { event, participation, actor: user, dbNow, reason: "event_cancelled", fullRefund: true });
    }
    await tx.update(events).set({ status: "cancelled", cancelledAt: dbNow }).where(eq(events.id, event.id));
    return active.length;
  });
  return { event: await getEvent(user, id), cancelledBookings };
}

export async function listParticipants(user: Profile, id: string) {
  const [event] = await db.select().from(events).where(eq(events.id, id)).limit(1);
  if (!event) throw notFound("Event");
  if (!canManageEvent(user, event)) throw forbidden();
  const rows = await db
    .select({ participation: participations, profile: profiles })
    .from(participations)
    .innerJoin(profiles, eq(profiles.id, participations.userId))
    .where(eq(participations.eventId, id))
    .orderBy(asc(participations.createdAt));
  return rows.map(({ participation, profile }) => ({
    participationId: participation.id,
    userId: profile.id,
    fullName: profile.fullName,
    email: profile.email,
    phone: profile.phone,
    status: participation.status,
    hasCar: participation.hasCar,
    needsSeat: participation.needsSeat,
    holdExpiresAt: participation.holdExpiresAt?.toISOString() ?? null,
    createdAt: participation.createdAt.toISOString(),
  }));
}
