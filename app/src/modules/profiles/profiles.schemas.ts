import { z } from "zod";
import { accountStatuses, roles, type Profile } from "../../db/schema.js";
import { istanbulDate } from "../../shared/time.js";

export const phoneSchema = z
  .string()
  .transform((value) => value.replace(/[\s()-]/g, ""))
  .pipe(z.string().regex(/^\+?[0-9]{10,15}$/, "Enter a valid phone number"));

export const birthDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD format")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), "Not a real date")
  .refine((value) => value <= istanbulDate(new Date()), "Birth date cannot be in the future")
  .refine((value) => value >= "1900-01-01", "Birth date is too far in the past");

export const updateMyProfileBody = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: phoneSchema.nullable().optional(),
    birthDate: birthDateSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Send at least one field");

export const profileResponse = z.object({
  id: z.string().uuid(),
  fullName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  birthDate: z.string().nullable(),
  role: z.enum(roles),
  status: z.enum(accountStatuses),
  isComplete: z.boolean(),
  createdAt: z.string(),
});

export const adminUserQuery = z.object({
  search: z.string().trim().max(120).optional(),
  role: z.enum(roles).optional(),
  status: z.enum(accountStatuses).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminUpdateUserBody = z
  .object({
    role: z.enum(roles).optional(),
    status: z.enum(accountStatuses).optional(),
  })
  .strict()
  .refine((value) => value.role !== undefined || value.status !== undefined, "Send role or status");

/** A profile is complete when the fields needed to join an event are present. */
export function isProfileComplete(profile: Pick<Profile, "fullName" | "phone" | "birthDate">): boolean {
  return profile.fullName.trim().length >= 2 && !!profile.phone && !!profile.birthDate;
}

export function toProfileResponse(profile: Profile): z.infer<typeof profileResponse> {
  return {
    id: profile.id,
    fullName: profile.fullName,
    email: profile.email,
    phone: profile.phone,
    birthDate: profile.birthDate,
    role: profile.role,
    status: profile.status,
    isComplete: isProfileComplete(profile),
    createdAt: profile.createdAt.toISOString(),
  };
}
