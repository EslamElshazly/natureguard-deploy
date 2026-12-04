import { Router } from "express";
import { z } from "zod";
import { authenticate, currentUser } from "../../middleware/auth.js";
import { body, params, validate } from "../../middleware/validate.js";
import { doc } from "../../openapi/registry.js";
import { sendData, uuidParam } from "../../shared/http.js";
import { toParticipationResponse } from "../participations/participations.service.js";
import { participationResponse } from "../participations/participations.schemas.js";
import { assignBody, offerCarBody, transportPreferenceBody, transportResponse, updateCarBody } from "./transport.schemas.js";
import {
  assignPassenger,
  getTransport,
  offerCar,
  removeAssignment,
  removeCar,
  setTransportPreference,
  updateCar,
} from "./transport.service.js";

export const transportRouter = Router();
const tag = "Transport";
const errors = ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE", "RESOURCE_NOT_FOUND"] as const;

doc({ method: "get", path: "/events/:id/transport", tag, summary: "Cars and seats for a camping event. Organizers see everything; participants see their own car in full and other cars as names and free seats.", auth: true, params: uuidParam, response: transportResponse, errors: [...errors] });
transportRouter.get("/events/:id/transport", authenticate(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await getTransport(currentUser(req), params(req, uuidParam).id));
});

const carCreated = z.object({ id: z.string().uuid(), seats: z.number() });
doc({ method: "post", path: "/events/:id/cars", tag, summary: "Offer my car (seats count passengers only). Needs a confirmed booking.", auth: true, params: uuidParam, body: offerCarBody, response: carCreated, status: 201, errors: [...errors, "CONFLICT", "VALIDATION_ERROR"] });
transportRouter.post("/events/:id/cars", authenticate(), validate({ params: uuidParam, body: offerCarBody }), async (req, res) => {
  const car = await offerCar(currentUser(req), params(req, uuidParam).id, body(req, offerCarBody));
  sendData(res, { id: car.id, seats: car.seats }, 201);
});

doc({ method: "patch", path: "/cars/:id", tag, summary: "Edit my car (driver, organizer or admin)", auth: true, params: uuidParam, body: updateCarBody, response: carCreated, errors: [...errors, "VALIDATION_ERROR"] });
transportRouter.patch("/cars/:id", authenticate(), validate({ params: uuidParam, body: updateCarBody }), async (req, res) => {
  const car = await updateCar(currentUser(req), params(req, uuidParam).id, body(req, updateCarBody));
  sendData(res, { id: car.id, seats: car.seats });
});

doc({ method: "delete", path: "/cars/:id", tag, summary: "Withdraw a car. Its passengers go back to needing a seat.", auth: true, params: uuidParam, status: 204, errors: [...errors] });
transportRouter.delete("/cars/:id", authenticate(), validate({ params: uuidParam }), async (req, res) => {
  await removeCar(currentUser(req), params(req, uuidParam).id);
  res.status(204).end();
});

const assignmentCreated = z.object({ id: z.string().uuid(), carId: z.string().uuid(), participationId: z.string().uuid() });
doc({ method: "post", path: "/cars/:id/assignments", tag, summary: "Give a confirmed participant a seat in this car (organizer or admin)", auth: true, params: uuidParam, body: assignBody, response: assignmentCreated, status: 201, errors: [...errors, "CONFLICT", "EVENT_FULL", "VALIDATION_ERROR"] });
transportRouter.post("/cars/:id/assignments", authenticate(), validate({ params: uuidParam, body: assignBody }), async (req, res) => {
  sendData(res, await assignPassenger(currentUser(req), params(req, uuidParam).id, body(req, assignBody).participationId), 201);
});

doc({ method: "delete", path: "/assignments/:id", tag, summary: "Free a seat (organizer, admin or the passenger)", auth: true, params: uuidParam, status: 204, errors: [...errors] });
transportRouter.delete("/assignments/:id", authenticate(), validate({ params: uuidParam }), async (req, res) => {
  await removeAssignment(currentUser(req), params(req, uuidParam).id);
  res.status(204).end();
});

doc({ method: "patch", path: "/participations/:id/transport", tag, summary: "Say whether I need a seat. Turning it off gives up any seat I hold.", auth: true, params: uuidParam, body: transportPreferenceBody, response: participationResponse, errors: [...errors] });
transportRouter.patch("/participations/:id/transport", authenticate(), validate({ params: uuidParam, body: transportPreferenceBody }), async (req, res) => {
  const updated = await setTransportPreference(currentUser(req), params(req, uuidParam).id, body(req, transportPreferenceBody).needsSeat);
  sendData(res, toParticipationResponse(updated));
});
