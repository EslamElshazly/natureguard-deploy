// Reviews: one per attended participant per completed event, published at once, never edited.
// Admins can hide a review that breaks the rules; hidden reviews disappear from public views.
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client.js";
import { events, participations, profiles, reviews, type Profile } from "../../db/schema.js";
import { AppError, forbidden, invalidState, notFound } from "../../shared/errors.js";
import { lockEvent } from "../participations/seats.js";

type ReviewRow = { review: typeof reviews.$inferSelect; authorName: string };

function toView(row: ReviewRow, includeHidden: boolean) {
  return {
    id: row.review.id,
    rating: row.review.rating,
    body: row.review.body,
    author: { id: row.review.userId, fullName: row.authorName },
    createdAt: row.review.createdAt.toISOString(),
    ...(includeHidden && { isHidden: row.review.isHidden }),
  };
}

export async function listReviews(viewer: Profile | undefined, eventId: string) {
  const [event] = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  if (!event) throw notFound("Event");
  const isAdmin = viewer?.role === "admin" && viewer.status === "active";
  const manages = isAdmin || (viewer?.role === "organizer" && event.organizerId === viewer.id);
  if (event.status !== "published" && event.status !== "completed" && !manages) throw notFound("Event");

  const rows = await db
    .select({ review: reviews, authorName: profiles.fullName })
    .from(reviews)
    .innerJoin(profiles, eq(profiles.id, reviews.userId))
    .where(and(eq(reviews.eventId, eventId), isAdmin ? undefined : eq(reviews.isHidden, false)))
    .orderBy(desc(reviews.createdAt));

  const shown = rows.filter((row) => !row.review.isHidden);
  const average = shown.length ? Math.round((shown.reduce((sum, row) => sum + row.review.rating, 0) / shown.length) * 10) / 10 : null;

  let canReview = false;
  let myReviewId: string | null = null;
  if (viewer && event.status === "completed") {
    const [attended] = await db
      .select({ id: participations.id })
      .from(participations)
      .where(and(eq(participations.eventId, eventId), eq(participations.userId, viewer.id), eq(participations.status, "attended")))
      .limit(1);
    const mine = rows.find((row) => row.review.userId === viewer.id);
    myReviewId = mine?.review.id ?? null;
    canReview = !!attended && !mine;
  }

  return {
    average,
    count: shown.length,
    canReview,
    myReviewId,
    reviews: rows.map((row) => toView(row, isAdmin)),
  };
}

export async function createReview(user: Profile, eventId: string, input: { rating: number; body: string }) {
  return db.transaction(async (tx) => {
    const { event } = await lockEvent(tx, eventId);
    if (event.status !== "completed") throw invalidState("Reviews open once the event is completed");
    const [attended] = await tx
      .select({ id: participations.id })
      .from(participations)
      .where(and(eq(participations.eventId, eventId), eq(participations.userId, user.id), eq(participations.status, "attended")))
      .limit(1);
    if (!attended) throw forbidden("Only people who attended can review this event");

    const [existing] = await tx.select({ id: reviews.id }).from(reviews).where(eq(reviews.participationId, attended.id)).limit(1);
    if (existing) throw new AppError("CONFLICT", "You already reviewed this event");

    const [review] = await tx
      .insert(reviews)
      .values({ eventId, participationId: attended.id, userId: user.id, rating: input.rating, body: input.body })
      .returning();
    return toView({ review: review!, authorName: user.fullName }, false);
  });
}

export async function setReviewHidden(admin: Profile, reviewId: string, hidden: boolean) {
  const [updated] = await db
    .update(reviews)
    .set(hidden ? { isHidden: true, hiddenBy: admin.id, hiddenAt: sql`now()` } : { isHidden: false, hiddenBy: null, hiddenAt: null })
    .where(eq(reviews.id, reviewId))
    .returning();
  if (!updated) throw notFound("Review");
  const [author] = await db.select({ fullName: profiles.fullName }).from(profiles).where(eq(profiles.id, updated.userId));
  return toView({ review: updated, authorName: author?.fullName ?? "" }, true);
}
