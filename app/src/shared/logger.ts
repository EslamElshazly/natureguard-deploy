// Structured JSON logs (pino). Every line carries the service name and the student ID, and the
// level is written as text ("info", "warn", "error") so Loki/Grafana can filter on it directly.
import pino from "pino";
import { env } from "../config/env.js";

export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL,
  base: { service: "natureguard-api", student: "Eslam Ashraf Elshazly", student_id: "20222022513" },
  formatters: { level: (label) => ({ level: label }) },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: ["req.headers.authorization", "req.headers.cookie", "*.password", "*.token"],
});
