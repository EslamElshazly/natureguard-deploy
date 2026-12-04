// Prometheus metrics for ESOF401 (Eslam Ashraf Elshazly, 20222022513).
// Prometheus scrapes GET /metrics every few seconds; Grafana draws the dashboard from it.
import type { RequestHandler } from "express";
import client from "prom-client";

export const registry = new client.Registry();
registry.setDefaultLabels({ app: "natureguard-api", student_id: "20222022513" });

// CPU, memory, event-loop lag and other Node.js process metrics.
client.collectDefaultMetrics({ register: registry });

export const httpRequestsTotal = new client.Counter({
  name: "http_requests_total",
  help: "Number of HTTP requests, by method, route and status code",
  labelNames: ["method", "route", "status_code"] as const,
  registers: [registry],
});

export const httpRequestDuration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP response time in seconds, by method, route and status code",
  labelNames: ["method", "route", "status_code"] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

// Uses the Express route pattern (e.g. /api/v1/events/:id), not the raw URL, so the
// number of label values stays small. Unknown paths are grouped as "unmatched".
function routeLabel(req: Parameters<RequestHandler>[0]): string {
  // Read when the response finishes; by then Express may have reset req.baseUrl, so the
  // mount prefix is taken from the original URL instead.
  const pattern = req.route?.path;
  if (typeof pattern !== "string") return "unmatched";
  const prefix = ["/api/v1", "/demo"].find((p) => req.originalUrl.startsWith(`${p}/`)) ?? "";
  return `${prefix}${pattern}`;
}

export const metricsMiddleware: RequestHandler = (req, res, next) => {
  if (req.path === "/metrics") return next();
  const stopTimer = httpRequestDuration.startTimer();
  res.on("finish", () => {
    const labels = { method: req.method, route: routeLabel(req), status_code: String(res.statusCode) };
    stopTimer(labels);
    httpRequestsTotal.inc(labels);
  });
  next();
};

export const metricsHandler: RequestHandler = async (_req, res) => {
  res.set("Content-Type", registry.contentType);
  res.end(await registry.metrics());
};
