// Hosted tests for camping transport and meals.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "../../src/db/client.js";
import {
  ORGANIZER,
  as,
  cleanTestData,
  completeProfile,
  integrationConfigured,
  participantEmail,
  publishedEvent,
  tokenFor,
} from "./helpers.js";

async function campWith(participants: number[]) {
  const event = await publishedEvent({ type: "camping", capacity: 10, title: "Logistics test camp" });
  const bookings: Record<number, string> = {};
  for (const n of participants) {
    await completeProfile(n);
    const res = await (await as(participantEmail(n))).post(`/api/v1/events/${event.id}/join`);
    if (res.status !== 201) throw new Error(`join failed: ${JSON.stringify(res.body)}`);
    bookings[n] = res.body.data.id;
  }
  return { event, bookings };
}

describe.skipIf(!integrationConfigured)("camping transport and meals (hosted)", () => {
  beforeAll(async () => {
    await cleanTestData();
    await Promise.all([ORGANIZER, ...[1, 2, 3, 4, 5].map(participantEmail)].map(tokenFor));
  });
  beforeEach(cleanTestData);
  afterAll(async () => {
    await cleanTestData();
    await closeDb();
  });

  it("lets a driver offer a car and the organizer seat a passenger, sharing phones only inside the car", async () => {
    const { event, bookings } = await campWith([1, 2, 3]);
    const driver = await as(participantEmail(1));
    const offered = await driver.post(`/api/v1/events/${event.id}/cars`, { seats: 3, vehicleDescription: "White Fiat Egea", plate: "34 ABC 123" });
    expect(offered.status).toBe(201);

    const passenger = await as(participantEmail(2));
    await passenger.patch(`/api/v1/participations/${bookings[2]}/transport`, { needsSeat: true });

    const organizer = await as(ORGANIZER);
    const before = await organizer.get(`/api/v1/events/${event.id}/transport`);
    expect(before.body.data.unassigned.map((p: { participationId: string }) => p.participationId)).toEqual([bookings[2]]);

    const assigned = await organizer.post(`/api/v1/cars/${offered.body.data.id}/assignments`, { participationId: bookings[2] });
    expect(assigned.status).toBe(201);

    const passengerView = await passenger.get(`/api/v1/events/${event.id}/transport`);
    expect(passengerView.body.data.cars).toHaveLength(1);
    expect(passengerView.body.data.cars[0].driver.phone).toMatch(/^\+90/);
    expect(passengerView.body.data.cars[0].plate).toBe("34 ABC 123");

    const outsider = await (await as(participantEmail(3))).get(`/api/v1/events/${event.id}/transport`);
    expect(outsider.body.data.cars).toHaveLength(0);
    expect(outsider.body.data.otherCars[0]).toEqual({ id: offered.body.data.id, driverName: expect.any(String), seats: 3, free: 2 });
    expect(JSON.stringify(outsider.body.data)).not.toContain("+90");
  });

  it("never overfills a car when two seats are assigned at once", async () => {
    const { event, bookings } = await campWith([1, 2, 3]);
    const car = await (await as(participantEmail(1))).post(`/api/v1/events/${event.id}/cars`, { seats: 1 });
    const organizer = await as(ORGANIZER);
    const results = await Promise.all(
      [2, 3].map((n) => organizer.post(`/api/v1/cars/${car.body.data.id}/assignments`, { participationId: bookings[n] })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.body?.error?.code === "EVENT_FULL")).toHaveLength(1);
  });

  it("only lets the organizer assign seats, and only on camping events", async () => {
    const { event, bookings } = await campWith([1, 2]);
    const car = await (await as(participantEmail(1))).post(`/api/v1/events/${event.id}/cars`, { seats: 2 });
    const byParticipant = await (await as(participantEmail(2))).post(`/api/v1/cars/${car.body.data.id}/assignments`, {
      participationId: bookings[2],
    });
    expect(byParticipant.status).toBe(403);

    const hike = await publishedEvent({ type: "hiking" });
    const res = await (await as(participantEmail(1))).post(`/api/v1/events/${hike.id}/cars`, { seats: 2 });
    expect(res.body.error.code).toBe("INVALID_STATE");
  });

  it("sends passengers back to the waiting list when their driver cancels", async () => {
    const { event, bookings } = await campWith([1, 2]);
    const driver = await as(participantEmail(1));
    const car = await driver.post(`/api/v1/events/${event.id}/cars`, { seats: 2 });
    const organizer = await as(ORGANIZER);
    await organizer.post(`/api/v1/cars/${car.body.data.id}/assignments`, { participationId: bookings[2] });

    const cancelled = await driver.post(`/api/v1/participations/${bookings[1]}/cancel`);
    expect(cancelled.status).toBe(200);

    const view = await organizer.get(`/api/v1/events/${event.id}/transport`);
    expect(view.body.data.cars).toHaveLength(0);
    expect(view.body.data.unassigned.map((p: { participationId: string }) => p.participationId)).toEqual([bookings[2]]);
  });

  it("handles meal options, choices, estimates and cleanup", async () => {
    const { event, bookings } = await campWith([1, 2]);
    const organizer = await as(ORGANIZER);
    const dinner = await organizer.post(`/api/v1/events/${event.id}/meals`, { name: "Campfire dinner", estimatedCostKurus: 15_000 });
    const breakfast = await organizer.post(`/api/v1/events/${event.id}/meals`, { name: "Breakfast", estimatedCostKurus: 8_000 });
    expect(dinner.status).toBe(201);

    const user = await as(participantEmail(1));
    const chosen = await user.put(`/api/v1/participations/${bookings[1]}/meals`, { mealIds: [dinner.body.data.id, breakfast.body.data.id] });
    expect(chosen.status).toBe(200);

    const mine = await user.get(`/api/v1/events/${event.id}/meals`);
    expect(mine.body.data.mySelection).toMatchObject({ estimatedTotalKurus: 23_000, isEstimate: true });

    const other = await publishedEvent({ type: "camping", title: "Other camp" });
    const foreign = await organizer.post(`/api/v1/events/${other.id}/meals`, { name: "Elsewhere" });
    const bad = await user.put(`/api/v1/participations/${bookings[1]}/meals`, { mealIds: [foreign.body.data.id] });
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");

    const removed = await organizer.delete(`/api/v1/meals/${dinner.body.data.id}`);
    expect(removed.body.data).toEqual({ deactivated: true });

    await user.post(`/api/v1/participations/${bookings[1]}/cancel`);
    const counts = await organizer.get(`/api/v1/events/${event.id}/meals`);
    const breakfastRow = counts.body.data.meals.find((m: { id: string }) => m.id === breakfast.body.data.id);
    expect(breakfastRow.selectionCount).toBe(0);
  });
});
