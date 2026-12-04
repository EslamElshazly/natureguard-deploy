import { Router } from "express";
import { z } from "zod";
import { authenticate, currentUser, optionalAuth } from "../../middleware/auth.js";
import { body, params, validate } from "../../middleware/validate.js";
import { doc } from "../../openapi/registry.js";
import { sendData, uuidParam } from "../../shared/http.js";
import { mealBody, mealsResponse, mealView, selectMealsBody, updateMealBody } from "./meals.schemas.js";
import { createMeal, deleteMeal, listMeals, selectMeals, updateMeal } from "./meals.service.js";

export const mealsRouter = Router();
const tag = "Meals";

doc({ method: "get", path: "/events/:id/meals", tag, summary: "Meal options of a camping event. Organizers also get counts; booked participants get their choices and an estimated total.", params: uuidParam, response: mealsResponse, errors: ["INVALID_STATE", "RESOURCE_NOT_FOUND"] });
mealsRouter.get("/events/:id/meals", optionalAuth(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await listMeals(req.user, params(req, uuidParam).id));
});

const toView = (meal: { id: string; name: string; description: string; estimatedCostKurus: number | null; isActive: boolean }) => ({
  id: meal.id,
  name: meal.name,
  description: meal.description,
  estimatedCostKurus: meal.estimatedCostKurus,
  isActive: meal.isActive,
});

doc({ method: "post", path: "/events/:id/meals", tag, summary: "Add a meal option (organizer or admin)", auth: true, params: uuidParam, body: mealBody, response: mealView, status: 201, errors: ["UNAUTHORIZED", "INVALID_STATE", "RESOURCE_NOT_FOUND", "VALIDATION_ERROR"] });
mealsRouter.post("/events/:id/meals", authenticate(), validate({ params: uuidParam, body: mealBody }), async (req, res) => {
  sendData(res, toView(await createMeal(currentUser(req), params(req, uuidParam).id, body(req, mealBody))), 201);
});

doc({ method: "patch", path: "/meals/:id", tag, summary: "Edit a meal option", auth: true, params: uuidParam, body: updateMealBody, response: mealView, errors: ["UNAUTHORIZED", "INVALID_STATE", "RESOURCE_NOT_FOUND"] });
mealsRouter.patch("/meals/:id", authenticate(), validate({ params: uuidParam, body: updateMealBody }), async (req, res) => {
  sendData(res, toView(await updateMeal(currentUser(req), params(req, uuidParam).id, body(req, updateMealBody))));
});

doc({ method: "delete", path: "/meals/:id", tag, summary: "Remove a meal option. If someone picked it, it is deactivated instead.", auth: true, params: uuidParam, response: z.object({ deactivated: z.boolean() }), errors: ["UNAUTHORIZED", "INVALID_STATE", "RESOURCE_NOT_FOUND"] });
mealsRouter.delete("/meals/:id", authenticate(), validate({ params: uuidParam }), async (req, res) => {
  sendData(res, await deleteMeal(currentUser(req), params(req, uuidParam).id));
});

doc({ method: "put", path: "/participations/:id/meals", tag, summary: "Replace my meal choices", auth: true, params: uuidParam, body: selectMealsBody, response: z.object({ mealIds: z.array(z.string().uuid()) }), errors: ["UNAUTHORIZED", "INVALID_STATE", "RESOURCE_NOT_FOUND", "VALIDATION_ERROR"] });
mealsRouter.put("/participations/:id/meals", authenticate(), validate({ params: uuidParam, body: selectMealsBody }), async (req, res) => {
  sendData(res, await selectMeals(currentUser(req), params(req, uuidParam).id, body(req, selectMealsBody).mealIds));
});
