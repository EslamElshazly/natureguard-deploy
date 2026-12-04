import { Router } from "express";
import { z } from "zod";
import { authenticate, currentUser, requireRole } from "../../middleware/auth.js";
import { body, params, query, validate } from "../../middleware/validate.js";
import { doc } from "../../openapi/registry.js";
import { pageMeta, sendData, uuidParam } from "../../shared/http.js";
import {
  adminUpdateUserBody,
  adminUserQuery,
  profileResponse,
  toProfileResponse,
  updateMyProfileBody,
} from "./profiles.schemas.js";
import { adminUpdateUser, listUsers, updateMyProfile } from "./profiles.service.js";

export const profilesRouter = Router();

doc({ method: "get", path: "/profiles/me", tag: "Profiles", summary: "Get my profile (works while suspended)", auth: true, response: profileResponse, errors: ["UNAUTHORIZED"] });
profilesRouter.get("/profiles/me", authenticate({ allowSuspended: true }), (req, res) => {
  sendData(res, toProfileResponse(currentUser(req)));
});

doc({ method: "patch", path: "/profiles/me", tag: "Profiles", summary: "Update my name, phone or birth date", auth: true, body: updateMyProfileBody, response: profileResponse, errors: ["UNAUTHORIZED", "FORBIDDEN", "VALIDATION_ERROR", "CONFLICT"] });
profilesRouter.patch("/profiles/me", authenticate(), validate({ body: updateMyProfileBody }), async (req, res) => {
  const updated = await updateMyProfile(currentUser(req), body(req, updateMyProfileBody));
  sendData(res, toProfileResponse(updated));
});

doc({ method: "get", path: "/admin/users", tag: "Admin", summary: "Search users", auth: true, query: adminUserQuery, response: z.array(profileResponse), errors: ["UNAUTHORIZED", "FORBIDDEN"] });
profilesRouter.get("/admin/users", authenticate(), requireRole("admin"), validate({ query: adminUserQuery }), async (req, res) => {
  const input = query(req, adminUserQuery);
  const { rows, total } = await listUsers(input);
  sendData(res, rows.map(toProfileResponse), 200, pageMeta(input, total));
});

doc({ method: "patch", path: "/admin/users/:id", tag: "Admin", summary: "Change another user's role or status", auth: true, params: uuidParam, body: adminUpdateUserBody, response: profileResponse, errors: ["UNAUTHORIZED", "FORBIDDEN", "RESOURCE_NOT_FOUND"] });
profilesRouter.patch(
  "/admin/users/:id",
  authenticate(),
  requireRole("admin"),
  validate({ params: uuidParam, body: adminUpdateUserBody }),
  async (req, res) => {
    const updated = await adminUpdateUser(currentUser(req), params(req, uuidParam).id, body(req, adminUpdateUserBody));
    sendData(res, toProfileResponse(updated));
  },
);
