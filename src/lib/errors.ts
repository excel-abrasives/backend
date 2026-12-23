export type ErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "PASSWORD_CHANGE_REQUIRED"
  | "NOT_FOUND"
  | "CONFLICT"
  | "BUSINESS_RULE"
  | "RATE_LIMITED"
  | "PAYLOAD_TOO_LARGE"
  | "INTERNAL";

/** Error carrying the contract's code + HTTP status. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const validationError = (message = "Invalid request", details?: Record<string, unknown>) =>
  new AppError("VALIDATION_ERROR", 400, message, details);
export const unauthenticated = (message = "Authentication required") =>
  new AppError("UNAUTHENTICATED", 401, message);
export const forbidden = (message = "Forbidden") => new AppError("FORBIDDEN", 403, message);
export const passwordChangeRequired = () =>
  new AppError(
    "PASSWORD_CHANGE_REQUIRED",
    403,
    "You must change your temporary password before continuing",
  );
export const notFound = (message = "Not found") => new AppError("NOT_FOUND", 404, message);
export const conflict = (message = "Conflict") => new AppError("CONFLICT", 409, message);
export const businessRule = (message: string, details?: Record<string, unknown>) =>
  new AppError("BUSINESS_RULE", 422, message, details);
export const rateLimited = (message = "Too many requests") =>
  new AppError("RATE_LIMITED", 429, message);
export const payloadTooLarge = (message = "Payload too large") =>
  new AppError("PAYLOAD_TOO_LARGE", 413, message);
