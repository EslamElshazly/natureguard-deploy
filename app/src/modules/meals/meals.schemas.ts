import { z } from "zod";

export const mealBody = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).default(""),
    estimatedCostKurus: z.number().int().min(0).max(10_000_000).nullable().optional(),
  })
  .strict();

export const updateMealBody = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(300).optional(),
    estimatedCostKurus: z.number().int().min(0).max(10_000_000).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Send at least one field");

export const selectMealsBody = z.object({ mealIds: z.array(z.string().uuid()).max(20) }).strict();

export const mealView = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string(),
  estimatedCostKurus: z.number().nullable(),
  isActive: z.boolean(),
  /** Organizer and admins only. */
  selectionCount: z.number().optional(),
  /** Participants with a booking only. */
  selected: z.boolean().optional(),
});

export const mealsResponse = z.object({
  meals: z.array(mealView),
  mySelection: z
    .object({
      participationId: z.string().uuid(),
      mealIds: z.array(z.string().uuid()),
      estimatedTotalKurus: z.number(),
      isEstimate: z.literal(true),
    })
    .nullable(),
});

export type MealsResponse = z.infer<typeof mealsResponse>;
