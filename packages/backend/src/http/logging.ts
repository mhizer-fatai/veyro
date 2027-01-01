/**
 * Fastify/Pino logger options with credential and PII redaction.
 * Request bodies are not logged by default, but error/serializer paths and
 * future log calls must never leak invite tokens, salts, or directory PII.
 */
export const SENSITIVE_LOG_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['x-api-key']",
  "req.body.inviteToken",
  "req.body.referenceSalt",
  "req.body.password",
  "req.body.email",
  "req.body.contactEmail",
  "req.body.fullName",
  "req.body.legalName",
  "req.body.taxId",
  "req.body.invoiceNumber",
  "req.body.poNumber",
  "req.body.username",
  "req.body.businessUsername",
  "inviteToken",
  "referenceSalt",
  "password",
  "email",
  "contactEmail",
  "fullName",
  "legalName",
  "taxId",
  "invoiceNumber",
  "poNumber",
  "username",
  "businessUsername",
] as const;

export function loggerOptions(nodeEnv: string | undefined) {
  if (nodeEnv === "test") return false as const;
  return {
    level: "info",
    redact: {
      paths: [...SENSITIVE_LOG_PATHS],
      censor: "[redacted]",
    },
  };
}
