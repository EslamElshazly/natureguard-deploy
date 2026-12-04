// Application errors with stable codes the frontend can rely on.
export const errorCodes = [
  "UNAUTHORIZED",
  "FORBIDDEN",
  "VALIDATION_ERROR",
  "PROFILE_INCOMPLETE",
  "AGE_RESTRICTED",
  "EVENT_FULL",
  "ALREADY_JOINED",
  "INVALID_STATE",
  "PAYMENT_REQUIRED",
  "PAYMENT_FAILED",
  "RESOURCE_NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof errorCodes)[number];

const statusByCode: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  VALIDATION_ERROR: 400,
  PROFILE_INCOMPLETE: 422,
  AGE_RESTRICTED: 422,
  EVENT_FULL: 409,
  ALREADY_JOINED: 409,
  INVALID_STATE: 409,
  PAYMENT_REQUIRED: 402,
  PAYMENT_FAILED: 402,
  RESOURCE_NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = statusByCode[code];
    this.details = details;
  }
}

export const notFound = (what: string) => new AppError("RESOURCE_NOT_FOUND", `${what} not found`);
export const forbidden = (message = "You are not allowed to do this") => new AppError("FORBIDDEN", message);
export const invalidState = (message: string) => new AppError("INVALID_STATE", message);
