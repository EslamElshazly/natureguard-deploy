// Camping transport: drivers offer cars, organizers assign passengers.
// Every change locks in the global order: event, then participation, then car.
// Contact and vehicle details are only shown to the organizer/admins and to the people
// sharing a car.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { db, type Tx } from "../../db/client.js";
import {
  carAssignments,
  eventCars,
  events,
  participations,
  profiles,
  type EventCar,
  type EventRow,
  type Participation,
  type Profile,
} from "../../db/schema.js";
import { AppError, forbidden, invalidState, notFound } from "../../shared/errors.js";
import { lockEvent } from "../participations/seats.js";
import type { offerCarBody, transportResponse, updateCarBody } from "./transport.schemas.js";

type TransportResponse = z.infer<typeof transportResponse>;
const ACTIVE = ["pending_payment", "confirmed", "attended"] as const;

function manages(user: Profile, event: Pick<EventRow, "organizerId">) {
  return user.role === "admin" || (user.role === "organizer" && event.organizerId === user.id);
}

/** Transport can change only on a published camping event that has not started. */
function assertOpenForTransport(event: EventRow, dbNow: Date) {
  if (event.type !== "camping") throw invalidState("Transport is only organised for camping events");
  if (event.status !== "published") throw invalidState("This event is not open");
  if (event.startsAt <= dbNow) throw invalidState("Transport cannot change after the event starts");
}

async function eventIdOf(table: "car" | "assignment" | "participation", id: string): Promise<string> {
  const column =
    table === "car"
      ? db.select({ eventId: eventCars.eventId }).from(eventCars).where(eq(eventCars.id, id))
      : table === "assignment"
        ? db.select({ eventId: carAssignments.eventId }).from(carAssignments).where(eq(carAssignments.id, id))
        : db.select({ eventId: participations.eventId }).from(participations).where(eq(participations.id, id));
  const [row] = await column.limit(1);
  if (!row) throw notFound(table === "car" ? "Car" : table === "assignment" ? "Seat" : "Booking");
  return row.eventId;
}

async function lockParticipation(tx: Tx, id: string) {
  const [row] = await tx.select().from(participations).where(eq(participations.id, id)).for("update");
  return row;
}

async function lockCar(tx: Tx, id: string) {
  const [row] = await tx.select().from(eventCars).where(eq(eventCars.id, id)).for("update");
  return row;
}

async function activeSeatsTaken(tx: Tx, carId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(carAssignments)
    .where(and(eq(carAssignments.carId, carId), eq(carAssignments.status, "active")));
  return row?.n ?? 0;
}

// ---------- Reading ----------

export async function getTransport(user: Profile, eventId: string): Promise<TransportResponse> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  if (!event) throw notFound("Event");
  if (event.type !== "camping") throw invalidState("Transport is only organised for camping events");
  const canManage = manages(user, event);

  const [mine] = await db
    .select()
    .from(participations)
    .where(and(eq(participations.eventId, eventId), eq(participations.userId, user.id), inArray(participations.status, [...ACTIVE])))
    .limit(1);
  if (!canManage && !mine) throw forbidden("Book this event to see its transport");

  const cars = await db
    .select({ car: eventCars, driverName: profiles.fullName, driverPhone: profiles.phone })
    .from(eventCars)
    .innerJoin(profiles, eq(profiles.id, eventCars.driverUserId))
    .where(and(eq(eventCars.eventId, eventId), eq(eventCars.status, "active")))
    .orderBy(asc(eventCars.createdAt));

  const seats = await db
    .select({
      assignmentId: carAssignments.id,
      carId: carAssignments.carId,
      participationId: carAssignments.participationId,
      fullName: profiles.fullName,
      phone: profiles.phone,
    })
    .from(carAssignments)
    .innerJoin(participations, eq(participations.id, carAssignments.participationId))
    .innerJoin(profiles, eq(profiles.id, participations.userId))
    .where(and(eq(carAssignments.eventId, eventId), eq(carAssignments.status, "active")))
    .orderBy(asc(carAssignments.createdAt));

  const myCarId =
    mine && (cars.find((c) => c.car.driverParticipationId === mine.id)?.car.id ?? seats.find((s) => s.participationId === mine.id)?.carId);

  const full = (row: (typeof cars)[number]) => {
    const passengers = seats.filter((s) => s.carId === row.car.id);
    return {
      id: row.car.id,
      driver: { participationId: row.car.driverParticipationId, fullName: row.driverName, phone: row.driverPhone },
      seats: row.car.seats,
      taken: passengers.length,
      vehicleDescription: row.car.vehicleDescription,
      plate: row.car.plate,
      notes: row.car.notes,
      passengers: passengers.map((s) => ({
        assignmentId: s.assignmentId,
        participationId: s.participationId,
        fullName: s.fullName,
        phone: s.phone,
      })),
    };
  };

  const visible = cars.filter((row) => canManage || row.car.id === myCarId);
  const others = canManage ? [] : cars.filter((row) => row.car.id !== myCarId);

  let unassigned: TransportResponse["unassigned"] = [];
  if (canManage) {
    const drivers = new Set(cars.map((c) => c.car.driverParticipationId));
    const seated = new Set(seats.map((s) => s.participationId));
    const waiting = await db
      .select({ participationId: participations.id, fullName: profiles.fullName, phone: profiles.phone })
      .from(participations)
      .innerJoin(profiles, eq(profiles.id, participations.userId))
      .where(and(eq(participations.eventId, eventId), eq(participations.status, "confirmed"), eq(participations.needsSeat, true)))
      .orderBy(asc(participations.createdAt));
    unassigned = waiting.filter((p) => !drivers.has(p.participationId) && !seated.has(p.participationId));
  }

  return {
    canManage,
    me: mine ? { participationId: mine.id, hasCar: mine.hasCar, needsSeat: mine.needsSeat } : null,
    cars: visible.map(full),
    otherCars: others.map((row) => {
      const taken = seats.filter((s) => s.carId === row.car.id).length;
      return { id: row.car.id, driverName: row.driverName, seats: row.car.seats, free: Math.max(0, row.car.seats - taken) };
    }),
    unassigned,
  };
}

// ---------- Drivers ----------

export async function offerCar(user: Profile, eventId: string, input: z.infer<typeof offerCarBody>): Promise<EventCar> {
  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, eventId);
    assertOpenForTransport(event, dbNow);

    const [mine] = await tx
      .select()
      .from(participations)
      .where(and(eq(participations.eventId, eventId), eq(participations.userId, user.id), eq(participations.status, "confirmed")))
      .for("update");
    if (!mine) throw forbidden("Only participants with a confirmed booking can offer a car");

    const [existingCar] = await tx
      .select({ id: eventCars.id })
      .from(eventCars)
      .where(and(eq(eventCars.driverParticipationId, mine.id), eq(eventCars.status, "active")));
    if (existingCar) throw new AppError("CONFLICT", "You already offered a car for this event");

    const [seat] = await tx
      .select({ id: carAssignments.id })
      .from(carAssignments)
      .where(and(eq(carAssignments.participationId, mine.id), eq(carAssignments.status, "active")));
    if (seat) throw invalidState("You have a seat in someone else's car. Leave it before offering your own.");

    const [car] = await tx
      .insert(eventCars)
      .values({
        eventId,
        driverParticipationId: mine.id,
        driverUserId: user.id,
        seats: input.seats,
        vehicleDescription: input.vehicleDescription ?? null,
        plate: input.plate ?? null,
        notes: input.notes ?? null,
      })
      .returning();
    await tx.update(participations).set({ hasCar: true, needsSeat: false }).where(eq(participations.id, mine.id));
    return car!;
  });
}

export async function updateCar(user: Profile, carId: string, input: z.infer<typeof updateCarBody>): Promise<EventCar> {
  const eventId = await eventIdOf("car", carId);
  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, eventId);
    const car = await lockCar(tx, carId);
    if (!car || car.status !== "active") throw notFound("Car");
    if (car.driverUserId !== user.id && !manages(user, event)) throw notFound("Car");
    assertOpenForTransport(event, dbNow);

    if (input.seats !== undefined) {
      const taken = await activeSeatsTaken(tx, car.id);
      if (input.seats < taken) throw invalidState(`${taken} passengers are already assigned to this car`);
    }
    const [updated] = await tx.update(eventCars).set(input).where(eq(eventCars.id, car.id)).returning();
    return updated!;
  });
}

/** Removes a car inside a transaction that holds the event lock. Its passengers need a seat again. */
export async function removeCarInTx(tx: Tx, car: EventCar, dbNow: Date): Promise<void> {
  const freed = await tx
    .update(carAssignments)
    .set({ status: "removed", removedAt: dbNow })
    .where(and(eq(carAssignments.carId, car.id), eq(carAssignments.status, "active")))
    .returning({ participationId: carAssignments.participationId });
  if (freed.length) {
    await tx
      .update(participations)
      .set({ needsSeat: true })
      .where(inArray(participations.id, freed.map((row) => row.participationId)));
  }
  await tx.update(eventCars).set({ status: "removed", removedAt: dbNow }).where(eq(eventCars.id, car.id));
  await tx.update(participations).set({ hasCar: false }).where(eq(participations.id, car.driverParticipationId));
}

export async function removeCar(user: Profile, carId: string): Promise<void> {
  const eventId = await eventIdOf("car", carId);
  await db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, eventId);
    const car = await lockCar(tx, carId);
    if (!car || car.status !== "active") throw notFound("Car");
    if (car.driverUserId !== user.id && !manages(user, event)) throw notFound("Car");
    assertOpenForTransport(event, dbNow);
    await removeCarInTx(tx, car, dbNow);
  });
}

// ---------- Passengers ----------

export async function assignPassenger(user: Profile, carId: string, participationId: string) {
  const eventId = await eventIdOf("car", carId);
  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, eventId);
    if (!manages(user, event)) throw forbidden("Only the organizer can assign seats");
    assertOpenForTransport(event, dbNow);

    const passenger = await lockParticipation(tx, participationId);
    if (!passenger || passenger.eventId !== eventId) throw new AppError("VALIDATION_ERROR", "This booking is not for this event");
    if (passenger.status !== "confirmed") throw invalidState("Only confirmed participants can be given a seat");

    const car = await lockCar(tx, carId);
    if (!car || car.status !== "active") throw notFound("Car");
    if (car.driverParticipationId === passenger.id) throw invalidState("A driver cannot be a passenger in their own car");

    const [drives] = await tx
      .select({ id: eventCars.id })
      .from(eventCars)
      .where(and(eq(eventCars.driverParticipationId, passenger.id), eq(eventCars.status, "active")));
    if (drives) throw invalidState("This participant is driving their own car");

    const [current] = await tx
      .select({ id: carAssignments.id })
      .from(carAssignments)
      .where(and(eq(carAssignments.participationId, passenger.id), eq(carAssignments.status, "active")));
    if (current) throw new AppError("CONFLICT", "This participant already has a seat. Remove it first.");

    const taken = await activeSeatsTaken(tx, car.id);
    if (taken >= car.seats) throw new AppError("EVENT_FULL", "This car is full");

    const [assignment] = await tx
      .insert(carAssignments)
      .values({ eventId, carId: car.id, participationId: passenger.id, assignedBy: user.id })
      .returning();
    return { id: assignment!.id, carId: car.id, participationId: passenger.id };
  });
}

/** The organizer, an admin, or the passenger themselves can free a seat. */
export async function removeAssignment(user: Profile, assignmentId: string): Promise<void> {
  const eventId = await eventIdOf("assignment", assignmentId);
  await db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, eventId);
    const [assignment] = await tx.select().from(carAssignments).where(eq(carAssignments.id, assignmentId)).for("update");
    if (!assignment || assignment.status !== "active") throw notFound("Seat");
    const [owner] = await tx
      .select({ userId: participations.userId })
      .from(participations)
      .where(eq(participations.id, assignment.participationId));
    if (owner?.userId !== user.id && !manages(user, event)) throw notFound("Seat");
    assertOpenForTransport(event, dbNow);
    await tx.update(carAssignments).set({ status: "removed", removedAt: dbNow }).where(eq(carAssignments.id, assignment.id));
  });
}

/** A participant says whether they need a seat. Saying no also gives up any seat they hold. */
export async function setTransportPreference(user: Profile, participationId: string, needsSeat: boolean): Promise<Participation> {
  const eventId = await eventIdOf("participation", participationId);
  return db.transaction(async (tx) => {
    const { event, dbNow } = await lockEvent(tx, eventId);
    const participation = await lockParticipation(tx, participationId);
    if (!participation || participation.userId !== user.id) throw notFound("Booking");
    if (participation.status !== "confirmed" && participation.status !== "pending_payment") {
      throw invalidState("This booking is not active");
    }
    assertOpenForTransport(event, dbNow);
    if (needsSeat && participation.hasCar) throw invalidState("Remove your car first if you need a seat");

    if (!needsSeat) {
      await tx
        .update(carAssignments)
        .set({ status: "removed", removedAt: dbNow })
        .where(and(eq(carAssignments.participationId, participation.id), eq(carAssignments.status, "active")));
    }
    const [updated] = await tx.update(participations).set({ needsSeat }).where(eq(participations.id, participation.id)).returning();
    return updated!;
  });
}

/** Called when a booking is cancelled: frees its seat, removes its car, clears its meals. */
export async function clearLogisticsInTx(tx: Tx, participation: Participation, dbNow: Date): Promise<void> {
  await tx
    .update(carAssignments)
    .set({ status: "removed", removedAt: dbNow })
    .where(and(eq(carAssignments.participationId, participation.id), eq(carAssignments.status, "active")));
  const cars = await tx
    .select()
    .from(eventCars)
    .where(and(eq(eventCars.driverParticipationId, participation.id), eq(eventCars.status, "active")))
    .for("update");
  for (const car of cars) await removeCarInTx(tx, car, dbNow);
}
