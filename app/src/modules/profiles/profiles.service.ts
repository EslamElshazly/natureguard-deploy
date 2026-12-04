import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import type { z } from "zod";
import { db } from "../../db/client.js";
import { profiles, type Profile } from "../../db/schema.js";
import { AppError, notFound } from "../../shared/errors.js";
import type { adminUpdateUserBody, adminUserQuery, updateMyProfileBody } from "./profiles.schemas.js";

export async function updateMyProfile(user: Profile, input: z.infer<typeof updateMyProfileBody>): Promise<Profile> {
  const [updated] = await db
    .update(profiles)
    .set({
      ...(input.fullName !== undefined && { fullName: input.fullName }),
      ...(input.phone !== undefined && { phone: input.phone }),
      ...(input.birthDate !== undefined && { birthDate: input.birthDate }),
    })
    .where(eq(profiles.id, user.id))
    .returning();
  if (!updated) throw notFound("Profile");
  return updated;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export async function listUsers(input: z.infer<typeof adminUserQuery>) {
  const filters: SQL[] = [];
  if (input.role) filters.push(eq(profiles.role, input.role));
  if (input.status) filters.push(eq(profiles.status, input.status));
  if (input.search) {
    const pattern = `%${escapeLike(input.search)}%`;
    filters.push(or(ilike(profiles.fullName, pattern), ilike(profiles.email, pattern))!);
  }
  const where = filters.length ? and(...filters) : undefined;
  const [rows, [totals]] = await Promise.all([
    db
      .select()
      .from(profiles)
      .where(where)
      .orderBy(desc(profiles.createdAt))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
    db.select({ total: count() }).from(profiles).where(where),
  ]);
  return { rows, total: totals?.total ?? 0 };
}

export async function adminUpdateUser(
  admin: Profile,
  targetId: string,
  input: z.infer<typeof adminUpdateUserBody>,
): Promise<Profile> {
  if (admin.id === targetId) {
    throw new AppError("FORBIDDEN", "Administrators cannot change their own role or status");
  }
  const [updated] = await db
    .update(profiles)
    .set({
      ...(input.role && { role: input.role }),
      ...(input.status && { status: input.status }),
    })
    .where(eq(profiles.id, targetId))
    .returning();
  if (!updated) throw notFound("User");
  return updated;
}
