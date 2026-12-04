import type { Profile } from "../db/schema.js";

declare global {
  namespace Express {
    interface Request {
      /** Set by `authenticate` once the token is verified and the profile is loaded. */
      user?: Profile;
      /** Parsed and validated inputs, set by `validate`. */
      valid: {
        body?: unknown;
        query?: unknown;
        params?: unknown;
      };
    }
  }
}

export {};
