import { Router } from "express";
import { z } from "zod";
import { authenticate, currentUser, optionalAuth, requireRole } from "../../middleware/auth.js";
import { body, params, query, validate } from "../../middleware/validate.js";
import { doc } from "../../openapi/registry.js";
import { pageMeta, sendData, uuidParam } from "../../shared/http.js";
import {
  createEventBody,
  eventResponse,
  listEventsQuery,
  myEventsQuery,
  participantRow,
  updateEventBody,
} from "./events.schemas.js";
import {
  cancelEvent,
  completeEvent,
  createEvent,
  deleteEvent,
  getEvent,
  listMyEvents,
  listParticipants,
  listPublicEvents,
  publishEvent,
  updateEvent,
} from "./events.service.js";

export const eventsRouter = Router();
const tag = "Events";

doc({ method: "get", path: "/events", tag, summary: "Browse published and completed events", query: listEventsQuery, response: z.array(eventResponse) });
eventsRouter.get("/events", validate({ query: listEventsQuery }), async (req, res) => {
  const input = query(req, listEventsQuery);
  const { rows, total } = await listPublicEvents(input);
  sendData(res, rows, 200, pageMeta(input, total));
});

doc({ method: "get", path: "/events/mine", tag, summary: "Events I organize, in every status", auth: true, query: myEventsQuery, response: z.array(eventResponse), errors: ["UNAUTHORIZED", "FORBIDDEN"] });
eventsRouter.get("/events/mine", authenticate(), requireRole("organizer"), validate({ query: myEventsQuery }), async (req, res) => {
  const input = query(req, myEventsQuery);
  const { rows, total } = await listMyEvents(currentUser(req), input);
  sendData(res, rows, 200, pageMeta(input, total));
});

doc({ method: "get", path: "/events/:id", tag, summary: "Event details. Drafts and cancelled events are visible only to their organizer and admins.", params: uuidParam, response: eventResponse, errors: ["RESOURCE_NOT_FOUND"] });
eventsRouter.get("/events/:id", optionalAuth(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await getEvent(req.user, params(req, uuidParam).id));
});

doc({ method: "post", path: "/events", tag, summary: "Create a draft event", auth: true, body: createEventBody, response: eventResponse, status: 201, errors: ["UNAUTHORIZED", "FORBIDDEN", "VALIDATION_ERROR"] });
eventsRouter.post("/events", authenticate(), requireRole("organizer"), validate({ body: createEventBody }), async (req, res) => {
  sendData(res, await createEvent(currentUser(req), body(req, createEventBody)), 201);
});

doc({ method: "patch", path: "/events/:id", tag, summary: "Edit a draft or an upcoming published event", auth: true, params: uuidParam, body: updateEventBody, response: eventResponse, errors: ["UNAUTHORIZED", "FORBIDDEN", "VALIDATION_ERROR", "INVALID_STATE", "RESOURCE_NOT_FOUND"] });
eventsRouter.patch("/events/:id", authenticate(), requireRole("organizer"), validate({ params: uuidParam, body: updateEventBody }), async (req, res) => {
  sendData(res, await updateEvent(currentUser(req), params(req, uuidParam).id, body(req, updateEventBody)));
});

doc({ method: "delete", path: "/events/:id", tag, summary: "Delete a draft", auth: true, params: uuidParam, status: 204, errors: ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE", "RESOURCE_NOT_FOUND"] });
eventsRouter.delete("/events/:id", authenticate(), requireRole("organizer"), validate({ params: uuidParam }), async (req, res) => {
  await deleteEvent(currentUser(req), params(req, uuidParam).id);
  res.status(204).end();
});

doc({ method: "post", path: "/events/:id/publish", tag, summary: "Publish a draft", auth: true, params: uuidParam, response: eventResponse, errors: ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE"] });
eventsRouter.post("/events/:id/publish", authenticate(), requireRole("organizer"), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await publishEvent(currentUser(req), params(req, uuidParam).id));
});

doc({ method: "post", path: "/events/:id/complete", tag, summary: "Mark a published event as completed after it ends", auth: true, params: uuidParam, response: eventResponse, errors: ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE"] });
eventsRouter.post("/events/:id/complete", authenticate(), requireRole("organizer"), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await completeEvent(currentUser(req), params(req, uuidParam).id));
});

const cancelEventResponse = z.object({ event: eventResponse, cancelledBookings: z.number() });
doc({ method: "post", path: "/events/:id/cancel", tag, summary: "Cancel a published event. Every active booking is cancelled with a full refund.", auth: true, params: uuidParam, response: cancelEventResponse, errors: ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE"] });
eventsRouter.post("/events/:id/cancel", authenticate(), requireRole("organizer"), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await cancelEvent(currentUser(req), params(req, uuidParam).id));
});

doc({ method: "get", path: "/events/:id/participants", tag, summary: "Bookings for an event, with contact details (organizer and admins only)", auth: true, params: uuidParam, response: z.array(participantRow), errors: ["UNAUTHORIZED", "FORBIDDEN", "RESOURCE_NOT_FOUND"] });
eventsRouter.get("/events/:id/participants", authenticate(), requireRole("organizer"), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await listParticipants(currentUser(req), params(req, uuidParam).id));
});
