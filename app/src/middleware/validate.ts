// Validates body, query and params with Zod and exposes the parsed values on req.valid.
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodTypeAny, z } from "zod";
import { AppError } from "../shared/errors.js";

type Schemas = { body?: ZodTypeAny; query?: ZodTypeAny; params?: ZodTypeAny };

export function validate(schemas: Schemas): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    req.valid ??= {};
    for (const part of ["params", "query", "body"] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) {
        const issues = result.error.issues.map((issue) => ({
          location: part,
          path: issue.path.join("."),
          message: issue.message,
        }));
        return next(new AppError("VALIDATION_ERROR", "Request validation failed", issues));
      }
      req.valid[part] = result.data;
    }
    next();
  };
}

export const body = <S extends ZodTypeAny>(req: Request, _schema: S) => req.valid.body as z.infer<S>;
export const query = <S extends ZodTypeAny>(req: Request, _schema: S) => req.valid.query as z.infer<S>;
export const params = <S extends ZodTypeAny>(req: Request, _schema: S) => req.valid.params as z.infer<S>;
