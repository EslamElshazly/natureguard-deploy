// Meal options for camping events, and each participant's choices.
// Options that someone already picked are deactivated instead of deleted, so choices stay valid.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { db } from "../../db/client.js";
import { eventMeals, events, participationMeals, participations, type EventRow, type Profile } from "../../db/schema.js";
import { AppError, invalidState, notFound } from "../../shared/errors.js";
import { lockEvent } from "../participations/seats.js";
import type { mealBody, MealsResponse, updateMealBody } from "./meals.schemas.js";

function manages(user: Profile | undefined, event: Pick<EventRow, "organizerId">) {
  return !!user && (user.role === "admin" || (user.role === "organizer" && event.organizerId === user.id));
}

function assertCamping(event: EventRow) {
  if (event.type !== "camping") throw invalidState("Meals are only offered for camping events");
}

export async function listMeals(viewer: Profile | undefined, eventId: string): Promise<MealsResponse> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  if (!event) throw notFound("Event");
  const canManage = manages(viewer, event);
  const publiclyVisible = event.status === "published" || event.status === "completed";
  if (!publiclyVisible && !canManage) throw notFound("Event");
  assertCamping(event);

  const meals = await db
    .select()
    .from(eventMeals)
    .where(and(eq(eventMeals.eventId, eventId), canManage ? undefined : eq(eventMeals.isActive, true)))
    .orderBy(asc(eventMeals.createdAt));

  const counts = new Map<string, number>();
  if (canManage && meals.length) {
    const rows = await db
      .select({ mealId: participationMeals.mealId, n: sql<number>`count(*)::int` })
      .from(participationMeals)
      .where(inArray(participationMeals.mealId, meals.map((meal) => meal.id)))
      .groupBy(participationMeals.mealId);
    for (const row of rows) counts.set(row.mealId, row.n);
  }

  let mySelection: MealsResponse["mySelection"] = null;
  if (viewer) {
    const [mine] = await db
      .select({ id: participations.id })
      .from(participations)
      .where(
        and(
          eq(participations.eventId, eventId),
          eq(participations.userId, viewer.id),
          inArray(participations.status, ["pending_payment", "confirmed", "attended"]),
        ),
      )
      .limit(1);
    if (mine) {
      const chosen = await db
        .select({ mealId: participationMeals.mealId })
        .from(participationMeals)
        .where(eq(participationMeals.participationId, mine.id));
      const ids = chosen.map((row) => row.mealId);
      const total = meals.filter((meal) => ids.includes(meal.id)).reduce((sum, meal) => sum + (meal.estimatedCostKurus ?? 0), 0);
      mySelection = { participationId: mine.id, mealIds: ids, estimatedTotalKurus: total, isEstimate: true };
    }
  }

  return {
    meals: meals.map((meal) => ({
      id: meal.id,
      name: meal.name,
      description: meal.description,
      estimatedCostKurus: meal.estimatedCostKurus,
      isActive: meal.isActive,
      ...(canManage && { selectionCount: counts.get(meal.id) ?? 0 }),
      ...(mySelection && { selected: mySelection.mealIds.includes(meal.id) }),
    })),
    mySelection,
  };
}

async function loadManagedEvent(user: Profile, eventId: string) {
  const [event] = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  if (!event || !manages(user, event)) throw notFound("Event");
  assertCamping(event);
  if (event.status !== "draft" && event.status !== "published") throw invalidState(`A ${event.status} event cannot change its meals`);
  return event;
}

export async function createMeal(user: Profile, eventId: string, input: z.infer<typeof mealBody>) {
  await loadManagedEvent(user, eventId);
  const [meal] = await db
    .insert(eventMeals)
    .values({ eventId, name: input.name, description: input.description, estimatedCostKurus: input.estimatedCostKurus ?? null })
    .returning();
  return meal!;
}

async function mealWithEvent(user: Profile, mealId: string) {
  const [meal] = await db.select().from(eventMeals).where(eq(eventMeals.id, mealId)).limit(1);
  if (!meal) throw notFound("Meal");
  await loadManagedEvent(user, meal.eventId);
  return meal;
}

export async function updateMeal(user: Profile, mealId: string, input: z.infer<typeof updateMealBody>) {
  const meal = await mealWithEvent(user, mealId);
  const [updated] = await db.update(eventMeals).set(input).where(eq(eventMeals.id, meal.id)).returning();
  return updated!;
}

/** Deletes an unused option; deactivates one that people already picked. */
export async function deleteMeal(user: Profile, mealId: string): Promise<{ deactivated: boolean }> {
  const meal = await mealWithEvent(user, mealId);
  return db.transaction(async (tx) => {
    await lockEvent(tx, meal.eventId);
    const [used] = await tx
      .select({ mealId: participationMeals.mealId })
      .from(participationMeals)
      .where(eq(participationMeals.mealId, meal.id))
      .limit(1);
    if (used) {
      await tx.update(eventMeals).set({ isActive: false }).where(eq(eventMeals.id, meal.id));
      return { deactivated: true };
    }
    await tx.delete(eventMeals).where(eq(eventMeals.id, meal.id));
    return { deactivated: false };
  });
}

/** Replaces a participant's meal choices. Every option must be active and belong to the event. */
export async function selectMeals(user: Profile, participationId: string, mealIds: string[]) {
  const [peek] = await db
    .select({ eventId: participations.eventId })
    .from(participations)
    .where(eq(participations.id, participationId))
    .limit(1);
  if (!peek) throw notFound("Booking");

  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, peek.eventId);
    const [participation] = await tx.select().from(participations).where(eq(participations.id, participationId)).for("update");
    if (!participation || participation.userId !== user.id) throw notFound("Booking");
    if (participation.status !== "confirmed" && participation.status !== "pending_payment") throw invalidState("This booking is not active");
    assertCamping(event);
    if (event.status !== "published" || event.startsAt <= dbNow) throw invalidState("Meal choices are closed for this event");

    const unique = [...new Set(mealIds)];
    if (unique.length) {
      const valid = await tx
        .select({ id: eventMeals.id })
        .from(eventMeals)
        .where(and(eq(eventMeals.eventId, event.id), eq(eventMeals.isActive, true), inArray(eventMeals.id, unique)));
      if (valid.length !== unique.length) {
        throw new AppError("VALIDATION_ERROR", "Some meals are not offered for this event");
      }
    }
    await tx.delete(participationMeals).where(eq(participationMeals.participationId, participation.id));
    if (unique.length) {
      await tx
        .insert(participationMeals)
        .values(unique.map((mealId) => ({ participationId: participation.id, mealId, eventId: event.id })));
    }
    return { mealIds: unique };
  });
}
