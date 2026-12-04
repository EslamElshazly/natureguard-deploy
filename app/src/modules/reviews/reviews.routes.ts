import { Router } from "express";
import { z } from "zod";
import { authenticate, currentUser, optionalAuth, requireRole } from "../../middleware/auth.js";
import { body, params, validate } from "../../middleware/validate.js";
import { doc } from "../../openapi/registry.js";
import { sendData, uuidParam } from "../../shared/http.js";
import { createReview, listReviews, setReviewHidden } from "./reviews.service.js";

export const reviewsRouter = Router();
const tag = "Reviews";

const reviewBody = z
  .object({
    rating: z.number().int().min(1).max(5),
    body: z.string().trim().min(3).max(2000),
  })
  .strict();

const reviewView = z.object({
  id: z.string().uuid(),
  rating: z.number(),
  body: z.string(),
  author: z.object({ id: z.string().uuid(), fullName: z.string() }),
  createdAt: z.string(),
  isHidden: z.boolean().optional().describe("Admins only"),
});

const reviewList = z.object({
  average: z.number().nullable(),
  count: z.number(),
  canReview: z.boolean(),
  myReviewId: z.string().uuid().nullable(),
  reviews: z.array(reviewView),
});

doc({ method: "get", path: "/events/:id/reviews", tag, summary: "Reviews of an event. Admins also see hidden ones.", params: uuidParam, response: reviewList, errors: ["RESOURCE_NOT_FOUND"] });
reviewsRouter.get("/events/:id/reviews", optionalAuth(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await listReviews(req.user, params(req, uuidParam).id));
});

doc({ method: "post", path: "/events/:id/reviews", tag, summary: "Review a completed event I attended. One per person; cannot be edited.", auth: true, params: uuidParam, body: reviewBody, response: reviewView, status: 201, errors: ["UNAUTHORIZED", "FORBIDDEN", "INVALID_STATE", "CONFLICT", "VALIDATION_ERROR"] });
reviewsRouter.post("/events/:id/reviews", authenticate(), validate({ params: uuidParam, body: reviewBody }), async (req, res) => {
  sendData(res, await createReview(currentUser(req), params(req, uuidParam).id, body(req, reviewBody)), 201);
});

const hiddenBody = z.object({ hidden: z.boolean() }).strict();
doc({ method: "patch", path: "/admin/reviews/:id", tag: "Admin", summary: "Hide or show a review", auth: true, params: uuidParam, body: hiddenBody, response: reviewView, errors: ["UNAUTHORIZED", "FORBIDDEN", "RESOURCE_NOT_FOUND"] });
reviewsRouter.patch("/admin/reviews/:id", authenticate(), requireRole("admin"), validate({ params: uuidParam, body: hiddenBody }), async (req, res) => {
  sendData(res, await setReviewHidden(currentUser(req), params(req, uuidParam).id, body(req, hiddenBody).hidden));
});
