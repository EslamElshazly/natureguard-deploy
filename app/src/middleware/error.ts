// Maps every error to the stable error envelope. Internal details never reach the client.
import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError } from "../shared/errors.js";
import { logger } from "../shared/logger.js";

type PgError = { code?: string; constraint?: string };

function fromPostgres(error: PgError): AppError | null {
  switch (error.code) {
    case "23505":
      if (error.constraint === "participations_active_key") {
        return new AppError("ALREADY_JOINED", "You already have a booking for this event");
      }
      if (error.constraint === "reviews_participation_key") {
        return new AppError("CONFLICT", "You already reviewed this event");
      }
      if (error.constraint === "profiles_phone_key") {
        return new AppError("CONFLICT", "This phone number is already used by another account");
      }
      return new AppError("CONFLICT", "This record already exists");
    case "23503":
      return new AppError("INVALID_STATE", "A related record does not exist or is still in use");
    case "23514":
      return new AppError("VALIDATION_ERROR", "A value is outside the allowed range");
    case "55P03":
    case "57014":
      return new AppError("SERVICE_UNAVAILABLE", "The server is busy, please try again");
    default:
      return null;
  }
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError("RESOURCE_NOT_FOUND", "Route not found"));
};

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  let appError: AppError;
  if (error instanceof AppError) {
    appError = error;
  } else if (error?.type === "entity.parse.failed") {
    appError = new AppError("VALIDATION_ERROR", "The request body is not valid JSON");
  } else if (error?.type === "entity.too.large") {
    appError = new AppError("VALIDATION_ERROR", "The request body is too large");
  } else {
    const mapped = fromPostgres((error?.cause ?? error) as PgError);
    appError = mapped ?? new AppError("INTERNAL_ERROR", "Something went wrong");
  }

  if (appError.status >= 500) {
    logger.error({ err: error, path: req.path, method: req.method }, "request failed");
  }

  res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details === undefined ? {} : { details: appError.details }),
    },
  });
};
