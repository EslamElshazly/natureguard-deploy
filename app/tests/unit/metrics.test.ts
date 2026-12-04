// Checks the observability endpoints without a database: /metrics must expose the HTTP
// counter and histogram after a request has been served.
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";

let app: import("express").Express;

beforeAll(async () => {
  // Placeholder settings; no connection is opened by these tests.
  process.env.FRONTEND_ORIGIN ??= "http://localhost:3000";
  process.env.SUPABASE_URL ??= "https://example.supabase.co";
  process.env.DATABASE_URL ??= "postgresql://user:pass@127.0.0.1:1/postgres";
  process.env.ENABLE_DEMO_ENDPOINTS = "true";
  const { createApp } = await import("../../src/app.js");
  app = createApp();
});

describe("observability endpoints", () => {
  it("returns 404 with the error envelope for an unknown route", async () => {
    const res = await request(app).get("/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("RESOURCE_NOT_FOUND");
  });

  it("exposes request metrics in Prometheus format", async () => {
    const res = await request(app).get("/metrics");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.text).toContain("http_requests_total");
    expect(res.text).toContain("http_request_duration_seconds_bucket");
    expect(res.text).toContain('status_code="404"');
  });

  it("counts a failing request as a 500 on its route", async () => {
    const failed = await request(app).get("/demo/error");
    expect(failed.status).toBe(500);
    expect(failed.body.error.code).toBe("INTERNAL_ERROR");
    const metrics = await request(app).get("/metrics");
    expect(metrics.text).toMatch(/http_requests_total\{[^}]*route="\/demo\/error"[^}]*status_code="500"/);
  });
});
