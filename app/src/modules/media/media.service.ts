// Event photos. Flow: the backend approves an upload and picks a non-overwriting path, the
// browser uploads straight to Supabase Storage (a storage policy only accepts that exact path
// from that user), then the backend checks the stored file before recording it.
// Organizers can add photos to their events at any time; attended participants after completion.
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { env } from "../../config/env.js";
import { db } from "../../db/client.js";
import {
  MEDIA_BUCKET,
  MEDIA_MAX_BYTES,
  eventMedia,
  events,
  mediaContentTypes,
  mediaUploads,
  participations,
  profiles,
  type EventRow,
  type Profile,
} from "../../db/schema.js";
import { AppError, forbidden, invalidState, notFound } from "../../shared/errors.js";

export const UPLOAD_WINDOW_MINUTES = 15;
const MAX_PHOTOS_PER_EVENT = 60;
const MAX_OPEN_UPLOADS_PER_USER = 10;
const extension: Record<(typeof mediaContentTypes)[number], string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function publicUrl(path: string): string {
  return `${env.SUPABASE_URL}/storage/v1/object/public/${MEDIA_BUCKET}/${path}`;
}

function manages(user: Profile | undefined, event: Pick<EventRow, "organizerId">) {
  return !!user && (user.role === "admin" || (user.role === "organizer" && event.organizerId === user.id));
}

async function loadEvent(id: string) {
  const [event] = await db.select().from(events).where(eq(events.id, id)).limit(1);
  if (!event) throw notFound("Event");
  return event;
}

/** Throws unless this user may add photos to this event right now. */
async function assertCanUpload(user: Profile, event: EventRow) {
  if (manages(user, event)) {
    if (event.status === "cancelled") throw invalidState("Photos cannot be added to a cancelled event");
    return;
  }
  if (event.status !== "completed") throw forbidden("Participants can add photos after the event is completed");
  const [attended] = await db
    .select({ id: participations.id })
    .from(participations)
    .where(and(eq(participations.eventId, event.id), eq(participations.userId, user.id), eq(participations.status, "attended")))
    .limit(1);
  if (!attended) throw forbidden("Only people who attended can add photos");
}

export async function requestUpload(
  user: Profile,
  eventId: string,
  input: { contentType: (typeof mediaContentTypes)[number]; sizeBytes: number },
) {
  const event = await loadEvent(eventId);
  await assertCanUpload(user, event);
  if (input.sizeBytes > MEDIA_MAX_BYTES) throw new AppError("VALIDATION_ERROR", "Photos can be at most 10 MB");

  const [counts] = await db
    .select({
      photos: sql<number>`(select count(*)::int from app.event_media m where m.event_id = ${eventId} and m.status = 'active')`,
      open: sql<number>`(select count(*)::int from app.media_uploads u where u.user_id = ${user.id} and u.status = 'pending' and u.expires_at > now())`,
    })
    .from(sql`(select 1) as one`);
  if ((counts?.photos ?? 0) >= MAX_PHOTOS_PER_EVENT) throw invalidState("This event already has the maximum number of photos");
  if ((counts?.open ?? 0) >= MAX_OPEN_UPLOADS_PER_USER) throw new AppError("RATE_LIMITED", "Too many uploads in progress, try again shortly");

  const path = `events/${eventId}/${randomUUID()}.${extension[input.contentType]}`;
  const [upload] = await db
    .insert(mediaUploads)
    .values({
      eventId,
      userId: user.id,
      path,
      contentType: input.contentType,
      expiresAt: sql`now() + make_interval(mins => ${UPLOAD_WINDOW_MINUTES})`,
    })
    .returning();
  return {
    uploadId: upload!.id,
    bucket: MEDIA_BUCKET,
    path,
    contentType: input.contentType,
    maxBytes: MEDIA_MAX_BYTES,
    expiresAt: upload!.expiresAt.toISOString(),
  };
}

/** Looks at the stored object through its public URL. */
async function inspectStoredObject(path: string): Promise<{ size: number; contentType: string } | null> {
  let response: Response;
  try {
    // The query string skips any CDN copy so we see what is actually stored now.
    response = await fetch(`${publicUrl(path)}?check=${Date.now()}`, { method: "HEAD" });
  } catch {
    throw new AppError("SERVICE_UNAVAILABLE", "Could not reach file storage");
  }
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) throw new AppError("SERVICE_UNAVAILABLE", "File storage did not answer");
  return {
    size: Number(response.headers.get("content-length") ?? "0"),
    contentType: (response.headers.get("content-type") ?? "").split(";")[0]!.trim(),
  };
}

export async function completeUpload(user: Profile, uploadId: string) {
  const [upload] = await db.select().from(mediaUploads).where(eq(mediaUploads.id, uploadId)).limit(1);
  if (!upload || upload.userId !== user.id) throw notFound("Upload");

  if (upload.status === "completed") {
    const [existing] = await db.select().from(eventMedia).where(eq(eventMedia.path, upload.path)).limit(1);
    if (existing) return toView(existing, user.fullName, user, await loadEvent(upload.eventId));
  }

  const event = await loadEvent(upload.eventId);
  await assertCanUpload(user, event);

  const stored = await inspectStoredObject(upload.path);
  if (!stored) throw invalidState("The file has not been uploaded yet");
  if (stored.size < 1 || stored.size > MEDIA_MAX_BYTES) throw new AppError("VALIDATION_ERROR", "Photos can be at most 10 MB");
  if (!(mediaContentTypes as readonly string[]).includes(stored.contentType)) {
    throw new AppError("VALIDATION_ERROR", "Only JPEG, PNG and WebP photos are accepted");
  }

  const media = await db.transaction(async (tx) => {
    // Only one request can flip pending -> completed, which makes completion idempotent.
    const [claimed] = await tx
      .update(mediaUploads)
      .set({ status: "completed" })
      .where(and(eq(mediaUploads.id, upload.id), eq(mediaUploads.status, "pending")))
      .returning();
    if (!claimed) {
      const [existing] = await tx.select().from(eventMedia).where(eq(eventMedia.path, upload.path)).limit(1);
      if (!existing) throw invalidState("This upload is no longer open");
      return existing;
    }
    const [created] = await tx
      .insert(eventMedia)
      .values({
        eventId: upload.eventId,
        uploaderId: user.id,
        path: upload.path,
        contentType: stored.contentType,
        sizeBytes: stored.size,
      })
      .returning();
    return created!;
  });
  return toView(media, user.fullName, user, event);
}

function toView(
  media: typeof eventMedia.$inferSelect,
  uploaderName: string,
  viewer: Profile | undefined,
  event: EventRow,
) {
  return {
    id: media.id,
    url: publicUrl(media.path),
    contentType: media.contentType,
    uploader: { id: media.uploaderId, fullName: uploaderName },
    createdAt: media.createdAt.toISOString(),
    canRemove: !!viewer && (media.uploaderId === viewer.id || manages(viewer, event)),
  };
}

export async function listMedia(viewer: Profile | undefined, eventId: string) {
  const event = await loadEvent(eventId);
  const visible = event.status === "published" || event.status === "completed" || manages(viewer, event);
  if (!visible) throw notFound("Event");

  const rows = await db
    .select({ media: eventMedia, uploaderName: profiles.fullName })
    .from(eventMedia)
    .innerJoin(profiles, eq(profiles.id, eventMedia.uploaderId))
    .where(and(eq(eventMedia.eventId, eventId), eq(eventMedia.status, "active")))
    .orderBy(asc(eventMedia.createdAt));

  let canUpload = false;
  if (viewer) {
    canUpload = await assertCanUpload(viewer, event).then(
      () => true,
      () => false,
    );
  }
  return {
    canUpload,
    maxBytes: MEDIA_MAX_BYTES,
    contentTypes: [...mediaContentTypes],
    media: rows.map((row) => toView(row.media, row.uploaderName, viewer, event)),
  };
}

/**
 * Removes a photo from the event (uploader, organizer or admin). Returns the storage path so
 * the caller can delete the file; a storage policy only allows that once the row is removed.
 */
export async function removeMedia(user: Profile, mediaId: string) {
  const [media] = await db.select().from(eventMedia).where(eq(eventMedia.id, mediaId)).limit(1);
  if (!media || media.status !== "active") throw notFound("Photo");
  const event = await loadEvent(media.eventId);
  if (media.uploaderId !== user.id && !manages(user, event)) throw notFound("Photo");
  await db
    .update(eventMedia)
    .set({ status: "removed", removedAt: sql`now()`, removedBy: user.id })
    .where(and(eq(eventMedia.id, media.id), eq(eventMedia.status, "active")));
  return { bucket: MEDIA_BUCKET, path: media.path };
}

/** Housekeeping: drop upload permissions that expired without being used. */
export async function sweepExpiredUploads(): Promise<number> {
  const rows = await db
    .delete(mediaUploads)
    .where(and(eq(mediaUploads.status, "pending"), gt(sql`now()`, mediaUploads.expiresAt)))
    .returning({ id: mediaUploads.id });
  return rows.length;
}
