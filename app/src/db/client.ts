// Postgres pool and Drizzle instance. The backend connects as the restricted natureguard_app role.
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { env } from "../config/env.js";
import * as schema from "./schema.js";

function sslOptions(): pg.ConnectionConfig["ssl"] {
  // The local demo database in docker-compose runs on the private Docker network without TLS.
  if (!env.DATABASE_SSL) return false;
  if (env.DATABASE_SSL_CA) {
    return { ca: readFileSync(env.DATABASE_SSL_CA, "utf8"), rejectUnauthorized: true };
  }
  // Encrypted but unverified. Set DATABASE_SSL_CA to the Supabase root CA to verify.
  return { rejectUnauthorized: false };
}

// On serverless hosts (Vercel) the app connects through Supavisor's transaction pooler
// (port 6543), which does not accept per-connection startup settings; the role already
// carries statement_timeout = 15s, so nothing is lost.
const viaTransactionPooler = /:6543\//.test(env.DATABASE_URL);

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL.replace(/[?&]sslmode=[^&]*/, ""),
  ssl: sslOptions(),
  max: viaTransactionPooler ? 3 : 5,
  // Requests that wait for an event lock must still get an answer, so these are bounded
  // but long enough for a burst of joins on the same event to drain.
  connectionTimeoutMillis: 15_000,
  idleTimeoutMillis: viaTransactionPooler ? 5_000 : 30_000,
  ...(viaTransactionPooler ? {} : { statement_timeout: 15_000 }),
  query_timeout: 14_000,
});

export const db = drizzle(pool, { schema, casing: "snake_case" });

export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

export async function closeDb(): Promise<void> {
  await pool.end();
}
