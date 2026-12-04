import { z } from "zod";
import { MAX_CAR_SEATS } from "../../db/schema.js";

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const offerCarBody = z
  .object({
    seats: z.number().int().min(1).max(MAX_CAR_SEATS),
    vehicleDescription: optionalText(120),
    plate: optionalText(20),
    notes: optionalText(500),
  })
  .strict();

export const updateCarBody = offerCarBody
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Send at least one field");

export const assignBody = z.object({ participationId: z.string().uuid() }).strict();

export const transportPreferenceBody = z.object({ needsSeat: z.boolean() }).strict();

const person = z.object({ participationId: z.string().uuid(), fullName: z.string(), phone: z.string().nullable() });
const passenger = person.extend({ assignmentId: z.string().uuid() });

export const carView = z.object({
  id: z.string().uuid(),
  driver: person,
  seats: z.number(),
  taken: z.number(),
  vehicleDescription: z.string().nullable(),
  plate: z.string().nullable(),
  notes: z.string().nullable(),
  passengers: z.array(passenger),
});

/** What a participant sees about cars they are not in: names and free seats only. */
export const carSummary = z.object({
  id: z.string().uuid(),
  driverName: z.string(),
  seats: z.number(),
  free: z.number(),
});

export const transportResponse = z.object({
  canManage: z.boolean(),
  me: z
    .object({ participationId: z.string().uuid(), hasCar: z.boolean(), needsSeat: z.boolean() })
    .nullable(),
  /** Full detail: every car for managers, otherwise only the car I drive or ride in. */
  cars: z.array(carView),
  /** Other cars, without contact or vehicle details. */
  otherCars: z.array(carSummary),
  /** Managers only: confirmed participants who asked for a seat and have none. */
  unassigned: z.array(person),
});

export type TransportResponse = z.infer<typeof transportResponse>;
