import { Router } from "express";
import { z } from "zod";
import { authenticate, currentUser, optionalAuth } from "../../middleware/auth.js";
import { body, params, validate } from "../../middleware/validate.js";
import { MEDIA_MAX_BYTES, mediaContentTypes } from "../../db/schema.js";
import { doc } from "../../openapi/registry.js";
import { sendData, uuidParam } from "../../shared/http.js";
import { completeUpload, listMedia, removeMedia, requestUpload } from "./media.service.js";

export const mediaRouter = Router();
const tag = "Media";

const requestBody = z
  .object({
    contentType: z.enum(mediaContentTypes),
    sizeBytes: z.number().int().min(1).max(MEDIA_MAX_BYTES),
  })
  .strict();

const uploadTicket = z.object({
  uploadId: z.string().uuid(),
  bucket: z.string(),
  path: z.string(),
  contentType: z.enum(mediaContentTypes),
  maxBytes: z.number(),
  expiresAt: z.string(),
});

const mediaView = z.object({
  id: z.string().uuid(),
  url: z.string(),
  contentType: z.string(),
  uploader: z.object({ id: z.string().uuid(), fullName: z.string() }),
  createdAt: z.string(),
  canRemove: z.boolean(),
});

const mediaList = z.object({
  canUpload: z.boolean(),
  maxBytes: z.number(),
  contentTypes: z.array(z.string()),
  media: z.array(mediaView),
});

doc({ method: "get", path: "/events/:id/media", tag, summary: "Photos of an event, and whether I may add more", params: uuidParam, response: mediaList, errors: ["RESOURCE_NOT_FOUND"] });
mediaRouter.get("/events/:id/media", optionalAuth(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await listMedia(req.user, params(req, uuidParam).id));
});

doc({ method: "post", path: "/events/:id/media/uploads", tag, summary: "Ask to upload one photo. Returns the storage path to upload to (valid 15 minutes). Organizers any time; attended participants after completion.", auth: true, params: uuidParam, body: requestBody, response: uploadTicket, status: 201, errors: ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE", "RATE_LIMITED", "VALIDATION_ERROR"] });
mediaRouter.post("/events/:id/media/uploads", authenticate(), validate({ params: uuidParam, body: requestBody }), async (req, res) => {
  sendData(res, await requestUpload(currentUser(req), params(req, uuidParam).id, body(req, requestBody)), 201);
});

doc({ method: "post", path: "/media/uploads/:id/complete", tag, summary: "Confirm an upload. The server checks the stored file (type, size) before adding it. Idempotent.", auth: true, params: uuidParam, response: mediaView, errors: ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE", "VALIDATION_ERROR", "RESOURCE_NOT_FOUND"] });
mediaRouter.post("/media/uploads/:id/complete", authenticate(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await completeUpload(currentUser(req), params(req, uuidParam).id));
});

const removed = z.object({ bucket: z.string(), path: z.string() });
doc({ method: "delete", path: "/media/:id", tag, summary: "Remove a photo (uploader, organizer or admin). Returns the storage path so the client can delete the file.", auth: true, params: uuidParam, response: removed, errors: ["UNAUTHORIZED", "RESOURCE_NOT_FOUND"] });
mediaRouter.delete("/media/:id", authenticate(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await removeMedia(currentUser(req), params(req, uuidParam).id));
});
