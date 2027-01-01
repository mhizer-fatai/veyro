/**
 * Typed application errors. Services throw these; the Fastify error handler
 * maps them to a consistent JSON envelope: { error, message, details? }.
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class BadRequestError extends AppError {
  constructor(message = "Bad request", details?: unknown) {
    super(400, "bad_request", message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Unauthorized") {
    super(401, "unauthorized", message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Forbidden") {
    super(403, "forbidden", message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(404, "not_found", message);
  }
}

export class ConflictError extends AppError {
  constructor(message = "Conflict", details?: unknown) {
    super(409, "conflict", message, details);
  }
}

/** A global username is already used by a business or employee. */
export class UsernameTakenError extends AppError {
  constructor(username: string) {
    super(409, "username_taken", `Username @${username} is already taken`, { username });
  }
}

/** No pending claim exists for this employee username. */
export class ClaimNotFoundError extends AppError {
  constructor(username: string) {
    super(404, "claim_not_found", `No invitation found for @${username}`, { username });
  }
}

/** The username belongs to a different account type (e.g. a business). */
export class ClaimWrongTypeError extends AppError {
  constructor(
    username: string,
    public readonly accountType: "BUSINESS" | "EMPLOYEE",
  ) {
    super(
      409,
      "claim_wrong_type",
      accountType === "BUSINESS"
        ? `@${username} belongs to a Business account. Sign in as a Business instead.`
        : `@${username} belongs to an Employee account. Sign in as an Employee instead.`,
      { username, accountType },
    );
  }
}

/** Another wallet already claimed this username. */
export class ClaimAlreadyClaimedError extends AppError {
  constructor(username: string) {
    super(409, "claim_already_claimed", `@${username} has already been claimed by another wallet`, { username });
  }
}

/** The employee invite is missing, expired, revoked, consumed, or for another employee. */
export class ClaimInviteInvalidError extends AppError {
  constructor() {
    super(
      403,
      "claim_invite_invalid",
      "This invite link is invalid or has expired. Ask your employer to send a new invite link.",
    );
  }
}

/** No business exists for a business partner lookup username. */
export class BusinessNotFoundError extends AppError {
  constructor(username: string) {
    super(404, "business_not_found", `No business on Veyro uses @${username}`, { username });
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message = "Too many requests", details?: unknown) {
    super(429, "rate_limited", message, details);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "Service unavailable", code = "service_unavailable") {
    super(503, code, message);
  }
}

export class UpstreamError extends AppError {
  constructor(message = "Upstream request failed", code = "upstream_error") {
    super(502, code, message);
  }
}

/** True when `err` is a PostgreSQL unique-violation (23505). */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "23505";
}

/** Shape of an error envelope returned by the API. */
export interface ErrorEnvelope {
  error: string;
  message: string;
  details?: unknown;
}
