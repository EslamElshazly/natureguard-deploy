// Validates environment variables once at startup so a bad config fails fast.
import "dotenv/config";
import { z } from "zod";

const booleanString = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  FRONTEND_ORIGIN: z.string().url(),
  SUPABASE_URL: z.string().url(),
  DATABASE_URL: z.string().startsWith("postgres"),
  DATABASE_SSL_CA: z.string().optional().default(""),
  /** TLS to the database; "false" only for the local demo Postgres inside docker-compose. */
  DATABASE_SSL: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  PAYMENT_HOLD_MINUTES: z.coerce.number().int().min(1).max(240).default(30),
  ENABLE_MOCK_PAYMENTS: booleanString,
  /** Production API requests allowed per IP per minute. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(10).max(10_000).default(100),
  /** A public demonstration build: production settings, but the mock checkout stays on. */
  DEMO_MODE: booleanString,
  /** Mounts /demo/slow and /demo/error for the observability demo (ESOF401). */
  ENABLE_DEMO_ENDPOINTS: booleanString,
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`);
    // Only names and messages are printed, never values.
    console.error(`Invalid environment configuration:\n${problems.join("\n")}`);
    process.exit(1);
  }
  if (parsed.data.NODE_ENV === "production" && parsed.data.ENABLE_MOCK_PAYMENTS && !parsed.data.DEMO_MODE) {
    console.error("ENABLE_MOCK_PAYMENTS must be false in production (set DEMO_MODE=true for a demo deployment).");
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
