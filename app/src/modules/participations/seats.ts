// Seat accounting shared by events, participations and payments.
// A seat is taken by a confirmed or attended booking, or by a pending payment whose hold has
// not expired at `at`. Callers inside a transaction pass the database clock read after the
// event lock was taken, so a request that waited for the lock cannot count a stale hold.
import { and, eq, gt, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import type { DbOrTx, Tx } from "../../db/client.js";
import { events, participations, type EventRow } from "../../db/schema.js";
import { notFound } from "../../shared/errors.js";

export function seatTakenCondition(at: Date | SQL): SQL {
  return or(
    inArray(participations.status, ["confirmed", "attended"]),
    and(eq(participations.status, "pending_payment"), gt(participations.holdExpiresAt, at as Date)),
  )!;
}

export async function countTakenSeats(
  executor: DbOrTx,
  eventId: string,
  at: Date | SQL,
  excludeParticipationId?: string,
): Promise<number> {
  const conditions = [eq(participations.eventId, eventId), seatTakenCondition(at)];
  if (excludeParticipationId) conditions.push(ne(participations.id, excludeParticipationId));
  const [row] = await executor
    .select({ taken: sql<number>`count(*)::int` })
    .from(participations)
    .where(and(...conditions));
  return row?.taken ?? 0;
}

/** Taken seats for many events at once, evaluated at the current database time. */
export async function takenSeatsByEvent(executor: DbOrTx, eventIds: string[]): Promise<Map<string, number>> {
  if (eventIds.length === 0) return new Map();
  const rows = await executor
    .select({ eventId: participations.eventId, taken: sql<number>`count(*)::int` })
    .from(participations)
    .where(and(inArray(participations.eventId, eventIds), seatTakenCondition(sql`clock_timestamp()`)))
    .groupBy(participations.eventId);
  return new Map(rows.map((row) => [row.eventId, row.taken]));
}

/**
 * Locks the event row and returns it with the database clock read after the lock.
 * Every workflow that changes bookings takes this lock first (event, then participation,
 * then payment), which serializes them per event and avoids deadlocks.
 */
export async function lockEvent(tx: Tx, eventId: string): Promise<{ event: EventRow; dbNow: Date }> {
  const [event] = await tx.select().from(events).where(eq(events.id, eventId)).for("update");
  if (!event) throw notFound("Event");
  const result = await tx.execute<{ now: Date | string }>(sql`select clock_timestamp() as now`);
  const raw = result.rows[0]?.now;
  return { event, dbNow: raw instanceof Date ? raw : new Date(String(raw)) };
}
