// Demonstration endpoints for the ESOF401 observability demo. They are mounted only when
// ENABLE_DEMO_ENDPOINTS=true, so the real deployment never exposes them.
//   GET /demo/slow?ms=1500  -> answers after a delay (shows up in the response-time panel)
//   GET /demo/error         -> fails with 500 (shows up in the error-rate panel and error logs)
import { Router } from "express";
import { logger } from "./logger.js";

export const demoRouter = Router();

demoRouter.get("/slow", async (req, res) => {
  const requested = Number(req.query.ms ?? 1500);
  const ms = Number.isFinite(requested) ? Math.min(Math.max(requested, 0), 10_000) : 1500;
  if (ms > 1000) logger.warn({ delayMs: ms }, "demo: slow request on purpose");
  await new Promise((resolve) => setTimeout(resolve, ms));
  res.json({ status: "ok", delayMs: ms });
});

demoRouter.get("/error", () => {
  throw new Error("demo: simulated failure for the observability demo");
});
