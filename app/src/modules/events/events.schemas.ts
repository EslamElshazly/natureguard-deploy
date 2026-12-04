import { z } from "zod";
import { CAPACITY_LIMIT, difficulties, eventStatuses, eventTypes, participationStatuses } from "../../db/schema.js";

const isoDateTime = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const kurus = z.number().int().min(0).max(100_000_000);

const eventFields = {
  type: z.enum(eventTypes),
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().max(10_000).default(""),
  location: z.string().trim().min(2).max(200),
  meetingPoint: z.string().trim().min(2).max(200),
  distanceFromCenter: z.string().trim().max(100).nullable().optional(),
  difficulty: z.enum(difficulties).default("easy"),
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  capacity: z.number().int().min(1).max(30),
  feeKurus: kurus.default(0),
  estimatedSharedCostKurus: kurus.nullable().optional(),
  whatsappLink: z.string().url().max(300).nullable().optional(),
  coverImageUrl: z.string().url().max(500).nullable().optional(),
  tools: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
};

type CapacityAndTimes = { type?: (typeof eventTypes)[number]; capacity?: number; startsAt?: Date; endsAt?: Date };

/** Rules shared by the create schema and by updates, where they apply to the merged event. */
export function capacityAndTimeIssues(value: CapacityAndTimes): { path: string; message: string }[] {
  const issues: { path: string; message: string }[] = [];
  if (value.type && value.capacity !== undefined && value.capacity > CAPACITY_LIMIT[value.type]) {
    issues.push({
      path: "capacity",
      message: `${value.type} events allow at most ${CAPACITY_LIMIT[value.type]} participants`,
    });
  }
  if (value.startsAt && value.endsAt && value.endsAt <= value.startsAt) {
    issues.push({ path: "endsAt", message: "endsAt must be after startsAt" });
  }
  return issues;
}

export const createEventBody = z
  .object(eventFields)
  .strict()
  .superRefine((value, ctx) => {
    for (const issue of capacityAndTimeIssues(value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [issue.path], message: issue.message });
    }
  });

export const updateEventBody = z
  .object({
    type: eventFields.type.optional(),
    title: eventFields.title.optional(),
    description: z.string().trim().max(10_000).optional(),
    location: eventFields.location.optional(),
    meetingPoint: eventFields.meetingPoint.optional(),
    distanceFromCenter: eventFields.distanceFromCenter,
    difficulty: z.enum(difficulties).optional(),
    startsAt: isoDateTime.optional(),
    endsAt: isoDateTime.optional(),
    capacity: eventFields.capacity.optional(),
    feeKurus: kurus.optional(),
    estimatedSharedCostKurus: eventFields.estimatedSharedCostKurus,
    whatsappLink: eventFields.whatsappLink,
    coverImageUrl: eventFields.coverImageUrl,
    tools: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Send at least one field");

export type CreateEventInput = z.infer<typeof createEventBody>;
export type UpdateEventInput = z.infer<typeof updateEventBody>;


export const listEventsQuery = z.object({
  type: z.enum(eventTypes).optional(),
  q: z.string().trim().max(100).optional(),
  /** Istanbul calendar day, YYYY-MM-DD. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  tab: z.enum(["all", "free", "few_spots_left", "soonest"]).default("all"),
  when: z.enum(["upcoming", "past", "all"]).default("upcoming"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const myEventsQuery = z.object({
  status: z.enum(eventStatuses).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const eventResponse = z.object({
  id: z.string().uuid(),
  type: z.enum(eventTypes),
  title: z.string(),
  description: z.string(),
  location: z.string(),
  meetingPoint: z.string(),
  distanceFromCenter: z.string().nullable(),
  difficulty: z.enum(difficulties),
  startsAt: z.string(),
  endsAt: z.string(),
  capacity: z.number(),
  spotsLeft: z.number(),
  feeKurus: z.number(),
  currency: z.literal("TRY"),
  estimatedSharedCost: z
    .object({
      totalKurus: z.number(),
      perPersonKurus: z.number().nullable(),
      isEstimate: z.literal(true),
    })
    .nullable(),
  whatsappLink: z.string().nullable().describe("Only shown to the organizer, admins and people with a booking"),
  coverImageUrl: z.string().nullable(),
  status: z.enum(eventStatuses),
  organizer: z.object({ id: z.string().uuid(), fullName: z.string() }),
  tools: z.array(z.string()),
  publishedAt: z.string().nullable(),
  createdAt: z.string(),
  myParticipation: z
    .object({ id: z.string().uuid(), status: z.enum(participationStatuses), holdExpiresAt: z.string().nullable() })
    .nullable()
    .optional(),
});

export const participantRow = z.object({
  participationId: z.string().uuid(),
  userId: z.string().uuid(),
  fullName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  status: z.enum(participationStatuses),
  hasCar: z.boolean(),
  needsSeat: z.boolean(),
  holdExpiresAt: z.string().nullable(),
  createdAt: z.string(),
});
