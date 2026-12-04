import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { env } from "../../config/env.js";
import { db, type Tx } from "../../db/client.js";
import {
  events,
  participationMeals,
  participations,
  payments,
  type EventRow,
  type Participation,
  type Profile,
} from "../../db/schema.js";
import { AppError, forbidden, invalidState, notFound } from "../../shared/errors.js";
import { MIN_PARTICIPANT_AGE, REFUND_CUTOFF_HOURS, ageOn, hoursBetween } from "../../shared/time.js";
import { isProfileComplete } from "../profiles/profiles.schemas.js";
import { paymentProvider } from "../payments/provider.js";
import { clearLogisticsInTx } from "../transport/transport.service.js";
import type { joinEventBody, myParticipationsQuery, participationResponse } from "./participations.schemas.js";
import { countTakenSeats, lockEvent } from "./seats.js";

export function toParticipationResponse(p: Participation): z.infer<typeof participationResponse> {
  return {
    id: p.id,
    eventId: p.eventId,
    status: p.status,
    holdExpiresAt: p.holdExpiresAt?.toISOString() ?? null,
    hasCar: p.hasCar,
    needsSeat: p.needsSeat,
    cancelReason: p.cancelReason,
    createdAt: p.createdAt.toISOString(),
  };
}

export function holdUntil(dbNow: Date): Date {
  return new Date(dbNow.getTime() + env.PAYMENT_HOLD_MINUTES * 60_000);
}

/** Eligibility checks that depend only on the user and the event. */
export function assertEligible(user: Profile, event: EventRow, dbNow: Date): void {
  if (event.organizerId === user.id) throw forbidden("Organizers cannot join their own event");
  if (!isProfileComplete(user)) {
    throw new AppError("PROFILE_INCOMPLETE", "Add your name, phone number and birth date before joining an event");
  }
  if (ageOn(user.birthDate!, dbNow) < MIN_PARTICIPANT_AGE) {
    throw new AppError("AGE_RESTRICTED", `You must be at least ${MIN_PARTICIPANT_AGE} to join events`);
  }
}

/**
 * Joins an event. Serialized per event by locking the event row, so concurrent requests
 * for the last seat cannot both succeed. Free events confirm immediately; paid events
 * hold a seat for PAYMENT_HOLD_MINUTES while the user checks out.
 */
export async function joinEvent(user: Profile, eventId: string, input: z.infer<typeof joinEventBody>): Promise<Participation> {
  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, eventId);
    if (event.status !== "published") throw invalidState("This event is not open for booking");
    if (event.startsAt <= dbNow) throw invalidState("This event has already started");
    assertEligible(user, event, dbNow);

    const [existing] = await tx
      .select()
      .from(participations)
      .where(
        and(
          eq(participations.eventId, event.id),
          eq(participations.userId, user.id),
          inArray(participations.status, ["pending_payment", "confirmed", "attended"]),
        ),
      )
      .for("update");

    const existingHoldIsLive =
      existing?.status === "pending_payment" && existing.holdExpiresAt !== null && existing.holdExpiresAt > dbNow;
    if (existing && (existing.status !== "pending_payment" || existingHoldIsLive)) {
      throw new AppError("ALREADY_JOINED", "You already have a booking for this event");
    }

    const taken = await countTakenSeats(tx, event.id, dbNow, existing?.id);
    if (taken >= event.capacity) throw new AppError("EVENT_FULL", "This event is full");

    const camping = event.type === "camping";
    const isFree = event.feeKurus === 0;
    const values = {
      status: isFree ? ("confirmed" as const) : ("pending_payment" as const),
      holdExpiresAt: isFree ? null : holdUntil(dbNow),
      confirmedAt: isFree ? dbNow : null,
      hasCar: camping && input.hasCar,
      needsSeat: camping && input.needsSeat,
    };

    if (existing) {
      // An expired hold is renewed in place, which keeps the unique index happy.
      const [renewed] = await tx.update(participations).set(values).where(eq(participations.id, existing.id)).returning();
      return renewed!;
    }
    const [created] = await tx
      .insert(participations)
      .values({ eventId: event.id, userId: user.id, ...values })
      .returning();
    return created!;
  });
}

type CancelArgs = {
  event: EventRow;
  participation: Participation;
  actor: Profile;
  dbNow: Date;
  reason: string;
  /** Organizer and admin cancellations always refund in full. */
  fullRefund: boolean;
};

export type RefundOutcome = { refunded: boolean; amountKurus: number; reason: string } | null;

/**
 * Cancels one active booking inside a transaction that already holds the event lock.
 * Locks the booking's payments, refunds a succeeded payment when the rules allow it,
 * and closes any open checkout.
 */
export async function cancelParticipationInTx(tx: Tx, args: CancelArgs): Promise<RefundOutcome> {
  const { event, participation, actor, dbNow, reason, fullRefund } = args;
  const rows = await tx.select().from(payments).where(eq(payments.participationId, participation.id)).for("update");

  await tx
    .update(payments)
    .set({ status: "cancelled", completedAt: dbNow })
    .where(and(eq(payments.participationId, participation.id), eq(payments.status, "pending")));

  let outcome: RefundOutcome = null;
  const paid = rows.find((row) => row.status === "succeeded");
  if (paid) {
    const hoursLeft = hoursBetween(dbNow, event.startsAt);
    const refundable = fullRefund || hoursLeft >= REFUND_CUTOFF_HOURS;
    if (refundable) {
      await paymentProvider().refund(paid);
      await tx.update(payments).set({ status: "refunded", refundedAt: dbNow }).where(eq(payments.id, paid.id));
    }
    outcome = {
      refunded: refundable,
      amountKurus: refundable ? paid.amountKurus : 0,
      reason: fullRefund
        ? "Cancelled by the organizer or an administrator: full refund"
        : refundable
          ? `Cancelled at least ${REFUND_CUTOFF_HOURS} hours before the start: full refund`
          : `Cancelled less than ${REFUND_CUTOFF_HOURS} hours before the start: no refund`,
    };
  }

  // A cancelled booking gives up its seat, its car (passengers need a seat again) and its meals.
  await clearLogisticsInTx(tx, participation, dbNow);
  await tx.delete(participationMeals).where(eq(participationMeals.participationId, participation.id));

  await tx
    .update(participations)
    .set({ status: "cancelled", holdExpiresAt: null, cancelledAt: dbNow, cancelledBy: actor.id, cancelReason: reason })
    .where(eq(participations.id, participation.id));
  return outcome;
}

export async function cancelParticipation(actor: Profile, participationId: string) {
  // Read the event id first, then take the locks in the global order: event, participation, payment.
  const [peek] = await db
    .select({ eventId: participations.eventId })
    .from(participations)
    .where(eq(participations.id, participationId))
    .limit(1);
  if (!peek) throw notFound("Booking");

  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, peek.eventId);
    const [participation] = await tx.select().from(participations).where(eq(participations.id, participationId)).for("update");
    if (!participation) throw notFound("Booking");

    const isOwner = participation.userId === actor.id;
    const isManager = actor.role === "admin" || (actor.role === "organizer" && event.organizerId === actor.id);
    if (!isOwner && !isManager) throw notFound("Booking");
    if (participation.status !== "pending_payment" && participation.status !== "confirmed") {
      throw invalidState(`A ${participation.status} booking cannot be cancelled`);
    }

    const byManager = isManager && !isOwner;
    if (!byManager && event.startsAt <= dbNow) throw invalidState("Bookings cannot be cancelled after the event starts");

    const refund = await cancelParticipationInTx(tx, {
      event,
      participation,
      actor,
      dbNow,
      reason: byManager ? "cancelled_by_organizer" : "cancelled_by_participant",
      fullRefund: byManager,
    });
    const [updated] = await tx.select().from(participations).where(eq(participations.id, participationId));
    return { participation: toParticipationResponse(updated!), refund };
  });
}

export async function listMyParticipations(user: Profile, input: z.infer<typeof myParticipationsQuery>) {
  const where = and(eq(participations.userId, user.id), input.status ? eq(participations.status, input.status) : undefined);
  const [rows, [totals]] = await Promise.all([
    db
      .select({ participation: participations, event: events })
      .from(participations)
      .innerJoin(events, eq(events.id, participations.eventId))
      .where(where)
      .orderBy(desc(events.startsAt))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    db.select({ total: sql<number>`count(*)::int` }).from(participations).where(where),
  ]);
  return {
    rows: rows.map(({ participation, event }) => ({
      ...toParticipationResponse(participation),
      event: {
        id: event.id,
        title: event.title,
        type: event.type,
        startsAt: event.startsAt.toISOString(),
        location: event.location,
        feeKurus: event.feeKurus,
        status: event.status,
      },
    })),
    total: totals?.total ?? 0,
  };
}

/** Marks confirmed bookings of a completed event as attended. Idempotent for already attended ones. */
export async function markAttendance(actor: Profile, eventId: string, participationIds: string[]) {
  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, eventId);
    const isManager = actor.role === "admin" || (actor.role === "organizer" && event.organizerId === actor.id);
    if (!isManager) throw forbidden();
    if (event.status !== "completed") throw invalidState("Attendance can be marked only after the event is completed");

    const rows = await tx
      .select()
      .from(participations)
      .where(and(eq(participations.eventId, event.id), inArray(participations.id, participationIds)))
      .for("update");
    if (rows.length !== new Set(participationIds).size) {
      throw new AppError("VALIDATION_ERROR", "Some bookings do not belong to this event");
    }
    const invalid = rows.filter((row) => row.status !== "confirmed" && row.status !== "attended");
    if (invalid.length) throw invalidState("Only confirmed bookings can be marked as attended");

    const toMark = rows.filter((row) => row.status === "confirmed").map((row) => row.id);
    if (toMark.length) {
      await tx
        .update(participations)
        .set({ status: "attended", attendedAt: dbNow })
        .where(inArray(participations.id, toMark));
    }
    return { marked: toMark.length, alreadyAttended: rows.length - toMark.length };
  });
}
