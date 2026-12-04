// Helpers for hosted integration tests. They only touch users on the reserved
// natureguard.test domain and only delete rows those users own. Tables are never truncated.
import { and, eq, inArray, like, or } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { db } from "../../src/db/client.js";
import {
  carAssignments,
  eventCars,
  eventMeals,
  eventTools,
  events,
  participationMeals,
  participations,
  payments,
  profiles,
} from "../../src/db/schema.js";

export const TEST_DOMAIN = "@natureguard.test";
export const app = createApp();

const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? "";
const password = process.env.TEST_USER_PASSWORD ?? "";
export const integrationConfigured = Boolean(publishableKey && password);

const tokenCache = new Map<string, string>();

export async function tokenFor(email: string): Promise<string> {
  const cached = tokenCache.get(email);
  if (cached) return cached;
  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`Sign-in failed for ${email}: ${response.status}`);
  const json = (await response.json()) as { access_token: string };
  tokenCache.set(email, json.access_token);
  return json.access_token;
}

export const participantEmail = (n: number) => `ng-test-${String(n).padStart(2, "0")}${TEST_DOMAIN}`;
export const ORGANIZER = `ng-test-org${TEST_DOMAIN}`;
export const ADMIN = `ng-test-admin${TEST_DOMAIN}`;

export async function as(email: string) {
  const token = await tokenFor(email);
  const auth = { Authorization: `Bearer ${token}` };
  return {
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body?: object) => request(app).post(url).set(auth).send(body ?? {}),
    patch: (url: string, body: object) => request(app).patch(url).set(auth).send(body),
    put: (url: string, body: object) => request(app).put(url).set(auth).send(body),
    delete: (url: string) => request(app).delete(url).set(auth),
  };
}

export const publicApi = () => request(app);

/** Gives participant n a complete adult profile with a unique phone number. */
export async function completeProfile(n: number, birthDate = "1995-05-20") {
  await db
    .update(profiles)
    .set({ phone: `+90555${String(1_000_000 + n).slice(-7)}`, birthDate, status: "active" })
    .where(eq(profiles.email, participantEmail(n)));
}

/** Removes everything the test users created and resets their profiles. */
export async function cleanTestData() {
  const testProfiles = await db.select({ id: profiles.id, email: profiles.email }).from(profiles).where(like(profiles.email, `%${TEST_DOMAIN}`));
  const ids = testProfiles.map((profile) => profile.id);
  if (ids.length === 0) return;
  const testEvents = await db.select({ id: events.id }).from(events).where(inArray(events.organizerId, ids));
  const eventIds = testEvents.map((event) => event.id);

  const testParticipations = await db.select({ id: participations.id }).from(participations).where(inArray(participations.userId, ids));
  const participationIds = testParticipations.map((row) => row.id);
  const touchesTestData = (eventColumn: AnyPgColumn, participationColumn: AnyPgColumn) =>
    or(
      eventIds.length ? inArray(eventColumn, eventIds) : undefined,
      participationIds.length ? inArray(participationColumn, participationIds) : undefined,
    );
  if (eventIds.length || participationIds.length) {
    await db.delete(participationMeals).where(touchesTestData(participationMeals.eventId, participationMeals.participationId));
    await db.delete(carAssignments).where(touchesTestData(carAssignments.eventId, carAssignments.participationId));
    await db.delete(eventCars).where(touchesTestData(eventCars.eventId, eventCars.driverParticipationId));
  }
  if (eventIds.length) await db.delete(eventMeals).where(inArray(eventMeals.eventId, eventIds));

  await db.delete(payments).where(inArray(payments.userId, ids));
  if (eventIds.length) await db.delete(payments).where(inArray(payments.eventId, eventIds));
  await db.delete(participations).where(inArray(participations.userId, ids));
  if (eventIds.length) {
    await db.delete(participations).where(inArray(participations.eventId, eventIds));
    await db.delete(eventTools).where(inArray(eventTools.eventId, eventIds));
    await db.delete(events).where(inArray(events.id, eventIds));
  }
  await db
    .update(profiles)
    .set({ phone: null, birthDate: null, status: "active" })
    .where(and(like(profiles.email, `%${TEST_DOMAIN}`)));
  await db.update(profiles).set({ role: "participant" }).where(like(profiles.email, `ng-test-__${TEST_DOMAIN}`));
  await db.update(profiles).set({ role: "organizer" }).where(eq(profiles.email, ORGANIZER));
  await db.update(profiles).set({ role: "admin" }).where(eq(profiles.email, ADMIN));
}

/** Moves an event into the past, marks it completed and the given bookings as attended. */
export async function completeWithAttendance(eventId: string, attendedParticipationIds: string[]) {
  await db
    .update(events)
    .set({
      startsAt: new Date(Date.now() - 2 * 86_400_000),
      endsAt: new Date(Date.now() - 86_400_000),
      status: "completed",
      completedAt: new Date(),
    })
    .where(eq(events.id, eventId));
  if (attendedParticipationIds.length) {
    await db
      .update(participations)
      .set({ status: "attended", attendedAt: new Date() })
      .where(inArray(participations.id, attendedParticipationIds));
  }
}

/** Uploads bytes straight to Supabase Storage as the given user, like the browser does. */
export async function uploadToStorage(email: string, path: string, bytes: Uint8Array, contentType = "image/png") {
  const token = await tokenFor(email);
  return fetch(`${env.SUPABASE_URL}/storage/v1/object/event-media/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, apikey: publishableKey, "Content-Type": contentType, "x-upsert": "false" },
    body: bytes,
  });
}

export async function deleteFromStorage(email: string, path: string) {
  const token = await tokenFor(email);
  const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/event-media`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}`, apikey: publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: [path] }),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
}

/** A valid 1x1 PNG. */
export const TINY_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

export function futureIso(daysAhead: number, hour = 8) {
  const date = new Date(Date.now() + daysAhead * 86_400_000);
  date.setUTCHours(hour, 0, 0, 0);
  return date.toISOString();
}

export async function publishedEvent(overrides: Record<string, unknown> = {}) {
  const organizer = await as(ORGANIZER);
  const created = await organizer.post("/api/v1/events", {
    type: "hiking",
    title: "Integration test hike",
    location: "Belgrad Forest",
    meetingPoint: "Bahçeköy entrance",
    startsAt: futureIso(10, 5),
    endsAt: futureIso(10, 12),
    capacity: 10,
    ...overrides,
  });
  if (created.status !== 201) throw new Error(`create failed: ${JSON.stringify(created.body)}`);
  const published = await organizer.post(`/api/v1/events/${created.body.data.id}/publish`);
  if (published.status !== 200) throw new Error(`publish failed: ${JSON.stringify(published.body)}`);
  return published.body.data as { id: string; capacity: number; feeKurus: number };
}
