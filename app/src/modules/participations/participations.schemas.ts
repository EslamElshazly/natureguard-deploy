import { z } from "zod";
import { eventTypes, participationStatuses } from "../../db/schema.js";

export const joinEventBody = z
  .object({
    /** Camping only: the participant can drive. */
    hasCar: z.boolean().default(false),
    /** Camping only: the participant needs a seat in someone's car. */
    needsSeat: z.boolean().default(false),
  })
  .strict()
  .refine((value) => !(value.hasCar && value.needsSeat), "A driver does not need a seat")
  .default({});

export const attendanceBody = z
  .object({ participationIds: z.array(z.string().uuid()).min(1).max(100) })
  .strict();

export const participationResponse = z.object({
  id: z.string().uuid(),
  eventId: z.string().uuid(),
  status: z.enum(participationStatuses),
  holdExpiresAt: z.string().nullable(),
  hasCar: z.boolean(),
  needsSeat: z.boolean(),
  cancelReason: z.string().nullable(),
  createdAt: z.string(),
});

export const myParticipationResponse = participationResponse.extend({
  event: z.object({
    id: z.string().uuid(),
    title: z.string(),
    type: z.enum(eventTypes),
    startsAt: z.string(),
    location: z.string(),
    feeKurus: z.number(),
    status: z.string(),
  }),
});

export const cancelResultResponse = z.object({
  participation: participationResponse,
  refund: z.object({ refunded: z.boolean(), amountKurus: z.number(), reason: z.string() }).nullable(),
});

export const myParticipationsQuery = z.object({
  status: z.enum(participationStatuses).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
