// Express application: security middleware, versioned API routes, docs and error handling.
import cors from "cors";
import express, { Router } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { pool } from "./db/client.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import { eventsRouter } from "./modules/events/events.routes.js";
import { participationsRouter } from "./modules/participations/participations.routes.js";
import { paymentsRouter } from "./modules/payments/payments.routes.js";
import { mealsRouter } from "./modules/meals/meals.routes.js";
import { mediaRouter } from "./modules/media/media.routes.js";
import { reviewsRouter } from "./modules/reviews/reviews.routes.js";
import { profilesRouter } from "./modules/profiles/profiles.routes.js";
import { transportRouter } from "./modules/transport/transport.routes.js";
import { buildOpenApiDocument } from "./openapi/registry.js";
import { AppError } from "./shared/errors.js";
import { logger } from "./shared/logger.js";
import { demoRouter } from "./shared/demo.js";
import { metricsHandler, metricsMiddleware } from "./shared/metrics.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(helmet());
  app.use(cors({ origin: env.FRONTEND_ORIGIN, credentials: false, maxAge: 600 }));
  app.use(express.json({ limit: "100kb" }));
  app.use(metricsMiddleware);
  if (env.NODE_ENV !== "test") {
    app.use(
      pinoHttp({
        logger,
        // 5xx -> error, 4xx -> warn, everything else -> info, so logs can be filtered by level.
        customLogLevel: (_req, res, err) => {
          if (err || res.statusCode >= 500) return "error";
          if (res.statusCode >= 400) return "warn";
          return "info";
        },
        autoLogging: { ignore: (req) => req.url === "/metrics" || req.url === "/health" },
        // Keep request logs short: method, URL and status only (no headers).
        serializers: {
          req: (req) => ({ id: req.id, method: req.method, url: req.url }),
          res: (res) => ({ statusCode: res.statusCode }),
        },
        customSuccessMessage: (req, res, responseTime) =>
          `${req.method} ${req.url} -> ${res.statusCode} in ${Math.round(responseTime)} ms`,
        customErrorMessage: (req, res) => `${req.method} ${req.url} -> ${res.statusCode} failed`,
      }),
    );
  }

  app.get("/metrics", metricsHandler);

  if (env.NODE_ENV === "production") {
    app.use(
      "/api",
      rateLimit({
        windowMs: 60_000,
        limit: env.RATE_LIMIT_PER_MINUTE,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        handler: (_req, _res, next) => next(new AppError("RATE_LIMITED", "Too many requests, slow down")),
      }),
    );
  }

  app.get("/health", async (_req, res) => {
    try {
      await pool.query("select 1");
      res.json({ status: "ok" });
    } catch (error) {
      logger.warn({ err: error }, "health check: database is not reachable");
      res.status(503).json({ status: "degraded" });
    }
  });

  const api = Router();
  api.use(profilesRouter);
  api.use(eventsRouter);
  api.use(participationsRouter);
  api.use(paymentsRouter);
  api.use(transportRouter);
  api.use(mealsRouter);
  api.use(mediaRouter);
  api.use(reviewsRouter);
  app.use("/api/v1", api);
  if (env.ENABLE_DEMO_ENDPOINTS) app.use("/demo", demoRouter);

  if (env.NODE_ENV !== "production") {
    const document = buildOpenApiDocument();
    app.get("/openapi.json", (_req, res) => res.json(document));
    app.use("/docs", helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(document));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
