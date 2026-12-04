// Verifies the Supabase access token, then loads the current profile on every request so
// role changes and suspensions take effect immediately, even while a token is still valid.
import { eq } from "drizzle-orm";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from "jose";
import { env } from "../config/env.js";
import { db } from "../db/client.js";
import { profiles, type Role } from "../db/schema.js";
import { AppError } from "../shared/errors.js";

const issuer = `${env.SUPABASE_URL}/auth/v1`;
const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), {
  cooldownDuration: 30_000,
  cacheMaxAge: 10 * 60_000,
});

export async function verifyAccessToken(token: string): Promise<string> {
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: "authenticated" });
    if (typeof payload.sub !== "string" || payload.role !== "authenticated") {
      throw new AppError("UNAUTHORIZED", "Invalid access token");
    }
    return payload.sub;
  } catch (error) {
    if (error instanceof AppError) throw error;
    // A timeout or a network failure while fetching the signing keys is our problem, not the token's.
    const keysUnreachable = error instanceof joseErrors.JWKSTimeout || !(error instanceof joseErrors.JOSEError);
    if (keysUnreachable) {
      throw new AppError("SERVICE_UNAVAILABLE", "Could not verify the access token right now");
    }
    throw new AppError("UNAUTHORIZED", "Invalid or expired access token");
  }
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token || null;
}

async function loadProfile(userId: string) {
  const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId)).limit(1);
  if (!profile) throw new AppError("UNAUTHORIZED", "No profile exists for this account");
  return profile;
}

type AuthOptions = {
  /** Lets suspended users through. Used only for reading one's own profile. */
  allowSuspended?: boolean;
};

export function authenticate(options: AuthOptions = {}): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = bearerToken(req);
      if (!token) throw new AppError("UNAUTHORIZED", "Sign in to continue");
      const userId = await verifyAccessToken(token);
      const profile = await loadProfile(userId);
      if (profile.status === "suspended" && !options.allowSuspended) {
        throw new AppError("FORBIDDEN", "Your account is suspended");
      }
      req.user = profile;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Like authenticate, but a missing token is fine. An invalid token is still rejected. */
export function optionalAuth(): RequestHandler {
  const strict = authenticate();
  return (req, res, next) => (bearerToken(req) ? strict(req, res, next) : next());
}

const rank: Record<Role, number> = { participant: 0, organizer: 1, admin: 2 };

/** Organizers inherit participant permissions, admins inherit both. */
export function requireRole(minimum: Role): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(new AppError("UNAUTHORIZED", "Sign in to continue"));
    if (rank[req.user.role] < rank[minimum]) return next(new AppError("FORBIDDEN", "Your role cannot do this"));
    next();
  };
}

export function currentUser(req: Request) {
  if (!req.user) throw new AppError("UNAUTHORIZED", "Sign in to continue");
  return req.user;
}
