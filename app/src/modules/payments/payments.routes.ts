import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { authenticate, currentUser, requireRole } from "../../middleware/auth.js";
import { body, params, validate } from "../../middleware/validate.js";
import { doc } from "../../openapi/registry.js";
import { sendData, uuidParam } from "../../shared/http.js";
import { paymentStatuses, participationStatuses } from "../../db/schema.js";
import {
  completeMockPayment,
  getMyPayment,
  listRefundRequired,
  resolveRefundRequired,
  startCheckout,
} from "./payments.service.js";

export const paymentsRouter = Router();
const tag = "Payments";

const paymentView = z.object({
  id: z.string().uuid(),
  participationId: z.string().uuid(),
  eventId: z.string().uuid(),
  amountKurus: z.number(),
  currency: z.string(),
  provider: z.string(),
  status: z.enum(paymentStatuses),
  checkoutUrl: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});

const checkoutResponse = z.object({ payment: paymentView, holdExpiresAt: z.string() });
doc({ method: "post", path: "/participations/:id/checkout", tag, summary: "Start or resume checkout for a pending booking", auth: true, params: uuidParam, response: checkoutResponse, errors: ["UNAUTHORIZED", "EVENT_FULL", "INVALID_STATE", "RESOURCE_NOT_FOUND"] });
paymentsRouter.post("/participations/:id/checkout", authenticate(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await startCheckout(currentUser(req), params(req, uuidParam).id));
});

const myPaymentResponse = z.object({ payment: paymentView, eventTitle: z.string(), holdExpiresAt: z.string().nullable() });
doc({ method: "get", path: "/payments/:id", tag, summary: "One of my payments, with its event title and seat hold", auth: true, params: uuidParam, response: myPaymentResponse, errors: ["UNAUTHORIZED", "RESOURCE_NOT_FOUND"] });
paymentsRouter.get("/payments/:id", authenticate(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await getMyPayment(currentUser(req), params(req, uuidParam).id));
});

if (env.ENABLE_MOCK_PAYMENTS) {
  const mockBody = z.object({ outcome: z.enum(["success", "failure", "cancel"]) }).strict();
  const mockResponse = z.object({
    payment: paymentView,
    participationStatus: z.enum(participationStatuses),
    alreadyFinal: z.boolean(),
  });
  doc({ method: "post", path: "/payments/:id/mock-complete", tag, summary: "Development only: simulate the outcome of a mock checkout. Idempotent.", auth: true, params: uuidParam, body: mockBody, response: mockResponse, errors: ["UNAUTHORIZED", "RESOURCE_NOT_FOUND"] });
  paymentsRouter.post("/payments/:id/mock-complete", authenticate(), validate({ params: uuidParam, body: mockBody }), async (req, res) => {
    sendData(res, await completeMockPayment(currentUser(req), params(req, uuidParam).id, body(req, mockBody).outcome));
  });
}

doc({ method: "get", path: "/admin/payments/refund-required", tag: "Admin", summary: "Payments that succeeded after their seat was lost", auth: true, response: z.array(paymentView), errors: ["UNAUTHORIZED", "FORBIDDEN"] });
paymentsRouter.get("/admin/payments/refund-required", authenticate(), requireRole("admin"), async (_req, res) => {
  sendData(res, await listRefundRequired());
});

doc({ method: "post", path: "/admin/payments/:id/refund", tag: "Admin", summary: "Refund a payment flagged as refund_required", auth: true, params: uuidParam, response: paymentView, errors: ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE", "RESOURCE_NOT_FOUND"] });
paymentsRouter.post("/admin/payments/:id/refund", authenticate(), requireRole("admin"), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await resolveRefundRequired(params(req, uuidParam).id));
});
