import { Router } from "express";
import { z } from "zod";
import { authenticate, currentUser, requireRole } from "../../middleware/auth.js";
import { body, params, query, validate } from "../../middleware/validate.js";
import { doc } from "../../openapi/registry.js";
import { pageMeta, sendData, uuidParam } from "../../shared/http.js";
import {
  attendanceBody,
  cancelResultResponse,
  joinEventBody,
  myParticipationResponse,
  myParticipationsQuery,
  participationResponse,
} from "./participations.schemas.js";
import {
  cancelParticipation,
  joinEvent,
  listMyParticipations,
  markAttendance,
  toParticipationResponse,
} from "./participations.service.js";

export const participationsRouter = Router();
const tag = "Participations";

doc({ method: "post", path: "/events/:id/join", tag, summary: "Book a seat. Free events confirm at once; paid events hold a seat while you check out.", auth: true, params: uuidParam, body: joinEventBody, response: participationResponse, status: 201, errors: ["UNAUTHORIZED", "FORBIDDEN", "PROFILE_INCOMPLETE", "AGE_RESTRICTED", "EVENT_FULL", "ALREADY_JOINED", "INVALID_STATE", "RESOURCE_NOT_FOUND"] });
participationsRouter.post("/events/:id/join", authenticate(), validate({ params: uuidParam, body: joinEventBody }), async (req, res) => {
  const participation = await joinEvent(currentUser(req), params(req, uuidParam).id, body(req, joinEventBody));
  sendData(res, toParticipationResponse(participation), 201);
});

doc({ method: "get", path: "/participations/me", tag, summary: "My bookings", auth: true, query: myParticipationsQuery, response: z.array(myParticipationResponse), errors: ["UNAUTHORIZED"] });
participationsRouter.get("/participations/me", authenticate(), validate({ query: myParticipationsQuery }), async (req, res) => {
  const input = query(req, myParticipationsQuery);
  const { rows, total } = await listMyParticipations(currentUser(req), input);
  sendData(res, rows, 200, pageMeta(input, total));
});

doc({ method: "post", path: "/participations/:id/cancel", tag, summary: "Cancel a booking. Participants: before the start, refund only 48h+ ahead. Organizer/admin: any time, full refund.", auth: true, params: uuidParam, response: cancelResultResponse, errors: ["UNAUTHORIZED", "INVALID_STATE", "RESOURCE_NOT_FOUND"] });
participationsRouter.post("/participations/:id/cancel", authenticate(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await cancelParticipation(currentUser(req), params(req, uuidParam).id));
});

const attendanceResponse = z.object({ marked: z.number(), alreadyAttended: z.number() });
doc({ method: "post", path: "/events/:id/attendance", tag, summary: "Mark confirmed bookings of a completed event as attended", auth: true, params: uuidParam, body: attendanceBody, response: attendanceResponse, errors: ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE", "VALIDATION_ERROR"] });
participationsRouter.post(
  "/events/:id/attendance",
  authenticate(),
  requireRole("organizer"),
  validate({ params: uuidParam, body: attendanceBody }),
  async (req, res) => {
    sendData(res, await markAttendance(currentUser(req), params(req, uuidParam).id, body(req, attendanceBody).participationIds));
  },
);
