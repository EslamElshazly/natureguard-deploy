// Hosted tests for event photos (real Supabase Storage uploads) and reviews.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "../../src/db/client.js";
import {
  ADMIN,
  ORGANIZER,
  TINY_PNG,
  as,
  cleanTestData,
  completeProfile,
  completeWithAttendance,
  deleteFromStorage,
  integrationConfigured,
  participantEmail,
  publicApi,
  publishedEvent,
  tokenFor,
  uploadToStorage,
} from "./helpers.js";

async function eventWith(participants: number[]) {
  const event = await publishedEvent({ title: "Media test hike" });
  const bookings: Record<number, string> = {};
  for (const n of participants) {
    await completeProfile(n);
    const res = await (await as(participantEmail(n))).post(`/api/v1/events/${event.id}/join`);
    bookings[n] = res.body.data.id;
  }
  return { event, bookings };
}

/** Full browser flow: ticket, upload, confirm. Returns the media view and its storage path. */
async function addPhoto(email: string, eventId: string) {
  const client = await as(email);
  const ticket = await client.post(`/api/v1/events/${eventId}/media/uploads`, { contentType: "image/png", sizeBytes: TINY_PNG.length });
  if (ticket.status !== 201) throw new Error(`ticket failed: ${JSON.stringify(ticket.body)}`);
  const stored = await uploadToStorage(email, ticket.body.data.path, TINY_PNG);
  if (!stored.ok) throw new Error(`storage upload failed: ${stored.status} ${await stored.text()}`);
  const done = await client.post(`/api/v1/media/uploads/${ticket.body.data.uploadId}/complete`);
  return { ticket: ticket.body.data, done };
}

describe.skipIf(!integrationConfigured)("event photos and reviews (hosted)", () => {
  beforeAll(async () => {
    await cleanTestData();
    await Promise.all([ORGANIZER, ADMIN, ...[1, 2, 3].map(participantEmail)].map(tokenFor));
  });
  beforeEach(cleanTestData);
  afterAll(async () => {
    await cleanTestData();
    await closeDb();
  });

  describe("photos", () => {
    it("lets the organizer upload a photo that the public can then see", async () => {
      const { event } = await eventWith([]);
      const { ticket, done } = await addPhoto(ORGANIZER, event.id);
      expect(done.status).toBe(200);
      expect(ticket.path).toMatch(new RegExp(`^events/${event.id}/[0-9a-f-]{36}\\.png$`));

      const again = await (await as(ORGANIZER)).post(`/api/v1/media/uploads/${ticket.uploadId}/complete`);
      expect(again.body.data.id).toBe(done.body.data.id);

      const list = await publicApi().get(`/api/v1/events/${event.id}/media`);
      expect(list.body.data.media).toHaveLength(1);
      expect(list.body.data.canUpload).toBe(false);
      const image = await fetch(list.body.data.media[0].url);
      expect(image.status).toBe(200);

      // Clean up the stored file through the normal removal flow.
      const removed = await (await as(ORGANIZER)).delete(`/api/v1/media/${done.body.data.id}`);
      expect(removed.status).toBe(200);
      const deleted = await deleteFromStorage(ORGANIZER, removed.body.data.path);
      expect(deleted.status).toBe(200);
      expect(deleted.body).toHaveLength(1);
    });

    it("rejects storage uploads to any path the backend did not approve", async () => {
      const { event } = await eventWith([]);
      const sneaky = await uploadToStorage(ORGANIZER, `events/${event.id}/my-own-name.png`, TINY_PNG);
      expect(sneaky.ok).toBe(false);

      const ticket = await (await as(ORGANIZER)).post(`/api/v1/events/${event.id}/media/uploads`, {
        contentType: "image/png",
        sizeBytes: TINY_PNG.length,
      });
      const stolen = await uploadToStorage(participantEmail(1), ticket.body.data.path, TINY_PNG);
      expect(stolen.ok).toBe(false);
    });

    it("will not record a photo that was never uploaded", async () => {
      const { event } = await eventWith([]);
      const organizer = await as(ORGANIZER);
      const ticket = await organizer.post(`/api/v1/events/${event.id}/media/uploads`, { contentType: "image/png", sizeBytes: 100 });
      const done = await organizer.post(`/api/v1/media/uploads/${ticket.body.data.uploadId}/complete`);
      expect(done.body.error.code).toBe("INVALID_STATE");
    });

    it("lets attended participants add photos only after the event is completed", async () => {
      const { event, bookings } = await eventWith([1, 2]);
      const early = await (await as(participantEmail(1))).post(`/api/v1/events/${event.id}/media/uploads`, {
        contentType: "image/png",
        sizeBytes: 100,
      });
      expect(early.status).toBe(403);

      await completeWithAttendance(event.id, [bookings[1]!]);
      const { done } = await addPhoto(participantEmail(1), event.id);
      expect(done.status).toBe(200);

      const notAttended = await (await as(participantEmail(2))).post(`/api/v1/events/${event.id}/media/uploads`, {
        contentType: "image/png",
        sizeBytes: 100,
      });
      expect(notAttended.status).toBe(403);

      const otherRemoves = await (await as(participantEmail(2))).delete(`/api/v1/media/${done.body.data.id}`);
      expect(otherRemoves.status).toBe(404);

      const ownRemoves = await (await as(participantEmail(1))).delete(`/api/v1/media/${done.body.data.id}`);
      expect(ownRemoves.status).toBe(200);
      expect((await deleteFromStorage(participantEmail(1), ownRemoves.body.data.path)).status).toBe(200);
    });
  });

  describe("reviews", () => {
    it("accepts one review per attendee of a completed event", async () => {
      const { event, bookings } = await eventWith([1, 2]);
      const attendee = await as(participantEmail(1));

      const tooEarly = await attendee.post(`/api/v1/events/${event.id}/reviews`, { rating: 5, body: "Great trip" });
      expect(tooEarly.body.error.code).toBe("INVALID_STATE");

      await completeWithAttendance(event.id, [bookings[1]!]);
      const first = await attendee.post(`/api/v1/events/${event.id}/reviews`, { rating: 4, body: "Lovely morning walk" });
      expect(first.status).toBe(201);
      const second = await attendee.post(`/api/v1/events/${event.id}/reviews`, { rating: 1, body: "Changed my mind" });
      expect(second.body.error.code).toBe("CONFLICT");

      const absent = await (await as(participantEmail(2))).post(`/api/v1/events/${event.id}/reviews`, { rating: 5, body: "Was not there" });
      expect(absent.status).toBe(403);

      const list = await publicApi().get(`/api/v1/events/${event.id}/reviews`);
      expect(list.body.data).toMatchObject({ average: 4, count: 1 });
      const mine = await attendee.get(`/api/v1/events/${event.id}/reviews`);
      expect(mine.body.data).toMatchObject({ canReview: false, myReviewId: first.body.data.id });
    });

    it("lets admins hide a review from everyone else", async () => {
      const { event, bookings } = await eventWith([1]);
      await completeWithAttendance(event.id, [bookings[1]!]);
      const review = await (await as(participantEmail(1))).post(`/api/v1/events/${event.id}/reviews`, { rating: 2, body: "Rude words here" });

      const byOrganizer = await (await as(ORGANIZER)).patch(`/api/v1/admin/reviews/${review.body.data.id}`, { hidden: true });
      expect(byOrganizer.status).toBe(403);

      const admin = await as(ADMIN);
      const hidden = await admin.patch(`/api/v1/admin/reviews/${review.body.data.id}`, { hidden: true });
      expect(hidden.body.data.isHidden).toBe(true);

      const publicList = await publicApi().get(`/api/v1/events/${event.id}/reviews`);
      expect(publicList.body.data).toMatchObject({ count: 0, reviews: [] });
      const adminList = await admin.get(`/api/v1/events/${event.id}/reviews`);
      expect(adminList.body.data.reviews[0].isHidden).toBe(true);
    });
  });
});
