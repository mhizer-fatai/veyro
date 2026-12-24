import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AppError, type ErrorEnvelope } from "../errors.js";

const PG_UNIQUE_VIOLATION = "23505";
const PG_FOREIGN_KEY_VIOLATION = "23503";
const PG_CHECK_VIOLATION = "23514";
const PG_INVALID_TEXT_REP = "22P02";
const PG_STRING_DATA_RIGHT = "22001";
const PG_NUMERIC_VALUE_OUT_OF_RANGE = "22003";
const PG_INVALID_DATETIME_FORMAT = "22007";
const PG_DATETIME_FIELD_OVERFLOW = "22008";

const CONSTRAINT_ERROR_CODES = new Set([
  PG_CHECK_VIOLATION,
  PG_INVALID_TEXT_REP,
  PG_STRING_DATA_RIGHT,
  PG_NUMERIC_VALUE_OUT_OF_RANGE,
  PG_INVALID_DATETIME_FORMAT,
  PG_DATETIME_FIELD_OVERFLOW,
]);

/**
 * Central error handler: maps AppError, Fastify validation failures and raw
 * PostgreSQL constraint errors to the stable `{ error, message, details? }` envelope.
 */
export function registerErrorHandlers(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof AppError) {
      const body: ErrorEnvelope = { error: error.code, message: error.message };
      if (error.details !== undefined) body.details = error.details;
      return reply.code(error.statusCode).send(body);
    }

    if (error.validation) {
      return reply.code(400).send({
        error: "bad_request",
        message: "Request validation failed",
        details: error.validation.map((issue) => {
          const params = issue.params as Record<string, unknown> | undefined;
          const missing = typeof params?.missingProperty === "string" ? params.missingProperty : "";
          return {
            path: issue.instancePath ? issue.instancePath.replace(/^\//, "") : missing,
            message: issue.message ?? "invalid value",
          };
        }),
      } satisfies ErrorEnvelope);
    }

    const pgCode = (error as { code?: string }).code;
    if (pgCode === PG_UNIQUE_VIOLATION) {
      return reply.code(409).send({ error: "conflict", message: "Resource already exists" } satisfies ErrorEnvelope);
    }
    if (pgCode === PG_FOREIGN_KEY_VIOLATION) {
      return reply
        .code(409)
        .send({ error: "conflict", message: "Referenced resource does not exist" } satisfies ErrorEnvelope);
    }
    if (pgCode && CONSTRAINT_ERROR_CODES.has(pgCode)) {
      return reply
        .code(400)
        .send({ error: "bad_request", message: "Input violates a database constraint" } satisfies ErrorEnvelope);
    }

    const statusCode = (error as { statusCode?: number }).statusCode;
    if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({
        error: statusCode === 429 ? "rate_limited" : "request_error",
        message: error.message || "Request error",
      } satisfies ErrorEnvelope);
    }

    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send({ error: "internal_error", message: "Internal server error" } satisfies ErrorEnvelope);
  });

  app.setNotFoundHandler((request, reply) => {
    return reply
      .code(404)
      .send({ error: "not_found", message: `Route ${request.method} ${request.url} not found` } satisfies ErrorEnvelope);
  });
}
