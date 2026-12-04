import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { db } from "../../db/client.js";
import { events, participations, payments, type Payment, type Profile } from "../../db/schema.js";
import { AppError, invalidState, notFound } from "../../shared/errors.js";
import { logger } from "../../shared/logger.js";
import { assertEligible, holdUntil } from "../participations/participations.service.js";
import { countTakenSeats, lockEvent } from "../participations/seats.js";
import { paymentProvider } from "./provider.js";

export type PaymentView = {
  id: string;
  participationId: string;
  eventId: string;
  amountKurus: number;
  currency: string;
  provider: string;
  status: Payment["status"];
  checkoutUrl: string | null;
  createdAt: string;
  completedAt: string | null;
};

function toPaymentView(payment: Payment, checkoutUrl: string | null = null): PaymentView {
  return {
    id: payment.id,
    participationId: payment.participationId,
    eventId: payment.eventId,
    amountKurus: payment.amountKurus,
    currency: payment.currency,
    provider: payment.provider,
    status: payment.status,
    checkoutUrl,
    createdAt: payment.createdAt.toISOString(),
    completedAt: payment.completedAt?.toISOString() ?? null,
  };
}

/**
 * Starts (or resumes) checkout for a pending booking. The amount always comes from the
 * event, never from the client. An expired hold is renewed if a seat is still free.
 */
export async function startCheckout(user: Profile, participationId: string) {
  const [peek] = await db
    .select({ eventId: participations.eventId, userId: participations.userId })
    .from(participations)
    .where(eq(participations.id, participationId))
    .limit(1);
  if (!peek || peek.userId !== user.id) throw notFound("Booking");

  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, peek.eventId);
    const [participation] = await tx.select().from(participations).where(eq(participations.id, participationId)).for("update");
    if (!participation) throw notFound("Booking");
    if (participation.status !== "pending_payment") throw invalidState("This booking does not need a payment");
    if (event.status !== "published" || event.startsAt <= dbNow) throw invalidState("This event is no longer open for booking");

    let holdExpiresAt = participation.holdExpiresAt!;
    if (holdExpiresAt <= dbNow) {
      assertEligible(user, event, dbNow);
      const taken = await countTakenSeats(tx, event.id, dbNow, participation.id);
      if (taken >= event.capacity) throw new AppError("EVENT_FULL", "Your hold expired and the event is now full");
      holdExpiresAt = holdUntil(dbNow);
      await tx.update(participations).set({ holdExpiresAt }).where(eq(participations.id, participation.id));
    }

    const [open] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.participationId, participation.id), eq(payments.status, "pending")))
      .for("update");

    const provider = paymentProvider();
    let payment = open;
    if (!payment || payment.amountKurus !== event.feeKurus) {
      if (payment) {
        // The fee changed since this checkout started; close it and start a new one.
        await tx.update(payments).set({ status: "cancelled", completedAt: dbNow }).where(eq(payments.id, payment.id));
      }
      const [created] = await tx
        .insert(payments)
        .values({
          participationId: participation.id,
          userId: user.id,
          eventId: event.id,
          amountKurus: event.feeKurus,
          currency: event.currency,
          provider: provider.name,
        })
        .returning();
      payment = created!;
    }
    const session = await provider.createCheckout(payment);
    if (payment.providerRef !== session.providerRef) {
      await tx.update(payments).set({ providerRef: session.providerRef }).where(eq(payments.id, payment.id));
    }
    return { payment: toPaymentView(payment, session.checkoutUrl), holdExpiresAt: holdExpiresAt.toISOString() };
  });
}

export type MockOutcome = "success" | "failure" | "cancel";

/**
 * Completes a mock checkout. Idempotent: a payment that already reached a final state is
 * returned unchanged. A success that arrives after the hold expired tries to take a seat
 * again; if the event is full the payment is flagged for refund instead of overbooking.
 */
export async function completeMockPayment(user: Profile, paymentId: string, outcome: MockOutcome) {
  const [peek] = await db.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
  if (!peek || peek.userId !== user.id || peek.provider !== "mock") throw notFound("Payment");

  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, peek.eventId);
    const [participation] = await tx.select().from(participations).where(eq(participations.id, peek.participationId)).for("update");
    const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update");
    if (!participation || !payment) throw notFound("Payment");

    if (payment.status !== "pending") {
      return { payment: toPaymentView(payment), participationStatus: participation.status, alreadyFinal: true };
    }

    if (outcome !== "success") {
      const [updated] = await tx
        .update(payments)
        .set({ status: outcome === "failure" ? "failed" : "cancelled", completedAt: dbNow })
        .where(eq(payments.id, payment.id))
        .returning();
      return { payment: toPaymentView(updated!), participationStatus: participation.status, alreadyFinal: false };
    }

    const holdIsLive =
      participation.status === "pending_payment" && participation.holdExpiresAt !== null && participation.holdExpiresAt > dbNow;

    let confirm = holdIsLive;
    if (!holdIsLive) {
      const reopenable =
        (participation.status === "pending_payment" ||
          (participation.status === "cancelled" && participation.cancelReason === "hold_expired")) &&
        event.status === "published" &&
        event.startsAt > dbNow;
      if (reopenable) {
        const [otherActive] = await tx
          .select({ id: participations.id })
          .from(participations)
          .where(
            and(
              eq(participations.eventId, event.id),
              eq(participations.userId, participation.userId),
              inArray(participations.status, ["pending_payment", "confirmed", "attended"]),
              sql`${participations.id} <> ${participation.id}`,
            ),
          )
          .limit(1);
        const taken = await countTakenSeats(tx, event.id, dbNow, participation.id);
        confirm = !otherActive && taken < event.capacity;
      }
    }

    if (confirm) {
      await tx
        .update(participations)
        .set({
          status: "confirmed",
          holdExpiresAt: null,
          confirmedAt: dbNow,
          cancelledAt: null,
          cancelledBy: null,
          cancelReason: null,
        })
        .where(eq(participations.id, participation.id));
      const [updated] = await tx
        .update(payments)
        .set({ status: "succeeded", completedAt: dbNow })
        .where(eq(payments.id, payment.id))
        .returning();
      return { payment: toPaymentView(updated!), participationStatus: "confirmed" as const, alreadyFinal: false };
    }

    // Money was taken but no seat can be given: flag for an administrator to refund.
    if (participation.status === "pending_payment") {
      await tx
        .update(participations)
        .set({ status: "cancelled", holdExpiresAt: null, cancelledAt: dbNow, cancelReason: "hold_expired" })
        .where(eq(participations.id, participation.id));
    }
    const [updated] = await tx
      .update(payments)
      .set({ status: "refund_required", completedAt: dbNow })
      .where(eq(payments.id, payment.id))
      .returning();
    logger.warn({ paymentId: payment.id }, "late payment success without a free seat; refund required");
    return { payment: toPaymentView(updated!), participationStatus: "cancelled" as const, alreadyFinal: false };
  });
}

/** One payment with its event, for the owner only (other users get 404). */
export async function getMyPayment(user: Profile, paymentId: string) {
  const [row] = await db
    .select({ payment: payments, eventTitle: events.title, holdExpiresAt: participations.holdExpiresAt })
    .from(payments)
    .innerJoin(events, eq(events.id, payments.eventId))
    .innerJoin(participations, eq(participations.id, payments.participationId))
    .where(eq(payments.id, paymentId))
    .limit(1);
  if (!row || row.payment.userId !== user.id) throw notFound("Payment");
  return {
    payment: toPaymentView(row.payment),
    eventTitle: row.eventTitle,
    holdExpiresAt: row.holdExpiresAt?.toISOString() ?? null,
  };
}

export async function listRefundRequired() {
  const rows = await db.select().from(payments).where(eq(payments.status, "refund_required")).orderBy(asc(payments.createdAt));
  return rows.map((row) => toPaymentView(row));
}

/** Admin action: refunds a payment that was flagged after a late success. */
export async function resolveRefundRequired(paymentId: string) {
  return db.transaction(async (tx) => {
    const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update");
    if (!payment) throw notFound("Payment");
    if (payment.status !== "refund_required") throw invalidState("This payment is not waiting for a refund");
    await paymentProvider().refund(payment);
    const [updated] = await tx
      .update(payments)
      .set({ status: "refunded", refundedAt: sql`clock_timestamp()` })
      .where(eq(payments.id, payment.id))
      .returning();
    return toPaymentView(updated!);
  });
}

/**
 * Tidies expired holds. Correctness never depends on this: every capacity check already
 * ignores holds past their expiry. Open checkouts stay pending so a late success can
 * still be handled by completeMockPayment.
 */
export async function sweepExpiredHolds(): Promise<number> {
  const expired = await db
    .update(participations)
    .set({
      status: "cancelled",
      holdExpiresAt: null,
      cancelledAt: sql`clock_timestamp()`,
      cancelReason: "hold_expired",
    })
    .where(and(eq(participations.status, "pending_payment"), lte(participations.holdExpiresAt, sql`clock_timestamp()`)))
    .returning({ id: participations.id });
  return expired.length;
}

export function startHoldSweeper(intervalMs = 60_000): () => void {
  const timer = setInterval(() => {
    sweepExpiredHolds()
      .then((count) => {
        if (count) logger.info({ count }, "expired payment holds released");
      })
      .catch((error) => logger.error({ err: error }, "hold sweep failed"));
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
