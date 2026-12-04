// Hosted integration tests against the real Supabase database and auth service.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "../../src/db/client.js";
import {
  ADMIN,
  ORGANIZER,
  as,
  cleanTestData,
  completeProfile,
  futureIso,
  integrationConfigured,
  participantEmail,
  publicApi,
  publishedEvent,
  tokenFor,
} from "./helpers.js";

describe.skipIf(!integrationConfigured)("NatureGuard API (hosted)", () => {
  beforeAll(async () => {
    await cleanTestData();
    // Sign everyone in up front so the concurrency test measures the API, not Supabase Auth.
    await Promise.all([ORGANIZER, ADMIN, ...Array.from({ length: 22 }, (_, i) => participantEmail(i + 1))].map(tokenFor));
  });
  beforeEach(cleanTestData);
  afterAll(async () => {
    await cleanTestData();
    await closeDb();
  });

  describe("profiles", () => {
    it("creates profiles through the signup trigger with safe defaults", async () => {
      const res = await (await as(participantEmail(1))).get("/api/v1/profiles/me");
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ role: "participant", status: "active", isComplete: false });
    });

    it("rejects unknown fields so users cannot set their own role", async () => {
      const res = await (await as(participantEmail(1))).patch("/api/v1/profiles/me", { role: "admin" });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("completes a profile and rejects a duplicate phone", async () => {
      const one = await as(participantEmail(1));
      const ok = await one.patch("/api/v1/profiles/me", { phone: "+90 555 111 22 33", birthDate: "1990-01-01" });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ phone: "+905551112233", isComplete: true });
      const dup = await (await as(participantEmail(2))).patch("/api/v1/profiles/me", { phone: "+905551112233" });
      expect(dup.status).toBe(409);
    });

    it("rejects requests without a valid token", async () => {
      const res = await publicApi().get("/api/v1/profiles/me").set("Authorization", "Bearer not-a-jwt");
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHORIZED");
    });
  });

  describe("events", () => {
    it("lets organizers create drafts that the public cannot see until published", async () => {
      const organizer = await as(ORGANIZER);
      const created = await organizer.post("/api/v1/events", {
        type: "camping",
        title: "Draft camp",
        location: "Şile",
        meetingPoint: "Kadıköy pier",
        startsAt: futureIso(14, 9),
        endsAt: futureIso(15, 9),
        capacity: 8,
        tools: ["Tent", "Sleeping bag", "tent"],
      });
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ status: "draft", tools: ["Tent", "Sleeping bag"], spotsLeft: 8 });
      const id = created.body.data.id;

      expect((await publicApi().get(`/api/v1/events/${id}`)).status).toBe(404);
      expect((await organizer.post(`/api/v1/events/${id}/publish`)).status).toBe(200);
      const visible = await publicApi().get(`/api/v1/events/${id}`);
      expect(visible.status).toBe(200);
      expect(visible.body.data.whatsappLink).toBeNull();
    });

    it("enforces the capacity limit of each event type", async () => {
      const res = await (await as(ORGANIZER)).post("/api/v1/events", {
        type: "camping",
        title: "Too big",
        location: "Şile",
        meetingPoint: "Kadıköy",
        startsAt: futureIso(5),
        endsAt: futureIso(6),
        capacity: 11,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });

    it("does not let participants create events", async () => {
      const res = await (await as(participantEmail(1))).post("/api/v1/events", {});
      expect(res.status).toBe(403);
    });

    it("lists published events with filters", async () => {
      await publishedEvent({ title: "Filter me hike", feeKurus: 0 });
      const res = await publicApi().get("/api/v1/events?q=filter%20me&tab=free");
      expect(res.status).toBe(200);
      expect(res.body.data.map((e: { title: string }) => e.title)).toContain("Filter me hike");
    });
  });

  describe("joining", () => {
    it("requires a complete adult profile", async () => {
      const event = await publishedEvent();
      const incomplete = await (await as(participantEmail(1))).post(`/api/v1/events/${event.id}/join`);
      expect(incomplete.body.error.code).toBe("PROFILE_INCOMPLETE");

      const seventeen = new Date();
      seventeen.setUTCFullYear(seventeen.getUTCFullYear() - 17);
      await completeProfile(2, seventeen.toISOString().slice(0, 10));
      const minor = await (await as(participantEmail(2))).post(`/api/v1/events/${event.id}/join`);
      expect(minor.body.error.code).toBe("AGE_RESTRICTED");
    });

    it("confirms free bookings and rejects a second booking", async () => {
      const event = await publishedEvent();
      await completeProfile(1);
      const user = await as(participantEmail(1));
      const first = await user.post(`/api/v1/events/${event.id}/join`);
      expect(first.status).toBe(201);
      expect(first.body.data.status).toBe("confirmed");
      const second = await user.post(`/api/v1/events/${event.id}/join`);
      expect(second.body.error.code).toBe("ALREADY_JOINED");
    });

    it("does not let organizers join their own event", async () => {
      const event = await publishedEvent();
      const res = await (await as(ORGANIZER)).post(`/api/v1/events/${event.id}/join`);
      expect(res.status).toBe(403);
    });

    it("never overbooks: 20 simultaneous joins for 10 seats give exactly 10 successes", async () => {
      const event = await publishedEvent({ capacity: 10 });
      await Promise.all(Array.from({ length: 20 }, (_, i) => completeProfile(i + 1)));
      const clients = await Promise.all(Array.from({ length: 20 }, (_, i) => as(participantEmail(i + 1))));
      const results = await Promise.all(clients.map((client) => client.post(`/api/v1/events/${event.id}/join`)));

      const ok = results.filter((r) => r.status === 201);
      const full = results.filter((r) => r.body?.error?.code === "EVENT_FULL");
      expect(ok).toHaveLength(10);
      expect(full).toHaveLength(10);

      const after = await publicApi().get(`/api/v1/events/${event.id}`);
      expect(after.body.data.spotsLeft).toBe(0);
    });
  });

  describe("payments and cancellation", () => {
    it("holds a seat for a paid event and confirms it after a mock payment", async () => {
      const event = await publishedEvent({ feeKurus: 25_000 });
      await completeProfile(1);
      const user = await as(participantEmail(1));

      const joined = await user.post(`/api/v1/events/${event.id}/join`);
      expect(joined.body.data.status).toBe("pending_payment");
      expect(joined.body.data.holdExpiresAt).not.toBeNull();

      const checkout = await user.post(`/api/v1/participations/${joined.body.data.id}/checkout`);
      expect(checkout.status).toBe(200);
      expect(checkout.body.data.payment).toMatchObject({ amountKurus: 25_000, currency: "TRY", status: "pending" });

      const paymentId = checkout.body.data.payment.id;
      const done = await user.post(`/api/v1/payments/${paymentId}/mock-complete`, { outcome: "success" });
      expect(done.body.data).toMatchObject({ participationStatus: "confirmed", alreadyFinal: false });

      const again = await user.post(`/api/v1/payments/${paymentId}/mock-complete`, { outcome: "failure" });
      expect(again.body.data).toMatchObject({ alreadyFinal: true });
      expect(again.body.data.payment.status).toBe("succeeded");
    });

    it("refunds a participant who cancels more than 48 hours ahead", async () => {
      const event = await publishedEvent({ feeKurus: 10_000 });
      await completeProfile(1);
      const user = await as(participantEmail(1));
      const joined = await user.post(`/api/v1/events/${event.id}/join`);
      const checkout = await user.post(`/api/v1/participations/${joined.body.data.id}/checkout`);
      await user.post(`/api/v1/payments/${checkout.body.data.payment.id}/mock-complete`, { outcome: "success" });

      const cancelled = await user.post(`/api/v1/participations/${joined.body.data.id}/cancel`);
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.data.participation.status).toBe("cancelled");
      expect(cancelled.body.data.refund).toMatchObject({ refunded: true, amountKurus: 10_000 });
    });

    it("cancels every booking with a full refund when the organizer cancels the event", async () => {
      const event = await publishedEvent();
      await Promise.all([1, 2, 3].map((n) => completeProfile(n)));
      for (const n of [1, 2, 3]) await (await as(participantEmail(n))).post(`/api/v1/events/${event.id}/join`);

      const res = await (await as(ORGANIZER)).post(`/api/v1/events/${event.id}/cancel`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ cancelledBookings: 3, event: { status: "cancelled" } });
    });

    it("hides other people's bookings", async () => {
      const event = await publishedEvent();
      await completeProfile(1);
      const joined = await (await as(participantEmail(1))).post(`/api/v1/events/${event.id}/join`);
      const res = await (await as(participantEmail(2))).post(`/api/v1/participations/${joined.body.data.id}/cancel`);
      expect(res.status).toBe(404);
    });
  });

  describe("administration", () => {
    it("stops an admin from changing their own role", async () => {
      const admin = await as(ADMIN);
      const me = await admin.get("/api/v1/profiles/me");
      const res = await admin.patch(`/api/v1/admin/users/${me.body.data.id}`, { role: "participant" });
      expect(res.status).toBe(403);
    });

    it("applies a suspension on the next request while the token is still valid", async () => {
      const admin = await as(ADMIN);
      const user = await as(participantEmail(3));
      const me = await user.get("/api/v1/profiles/me");

      const suspend = await admin.patch(`/api/v1/admin/users/${me.body.data.id}`, { status: "suspended" });
      expect(suspend.status).toBe(200);

      const blocked = await user.patch("/api/v1/profiles/me", { fullName: "Still here" });
      expect(blocked.status).toBe(403);
      const ownProfile = await user.get("/api/v1/profiles/me");
      expect(ownProfile.body.data.status).toBe("suspended");
    });
  });
});
