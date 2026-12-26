import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { BadRequestError } from "../errors.js";

// ---------------------------------------------------------------------------
// Reusable primitive schemas
// ---------------------------------------------------------------------------

/** EVM address (mixed-case accepted, normalised to lowercase). */
export const walletSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, "must be a 20-byte hex address")
  .transform((value) => value.toLowerCase());

/** Ciphertext handle / tx hash / bytes32: lowercase 0x + 64 hex chars (matches DB CHECK). */
export const bytes32Schema = z.string().regex(/^0x[0-9a-f]{64}$/, "must be a lowercase 0x-prefixed 32-byte hex value");

/**
 * Global @username: lowercase, 3–30 chars, letters/numbers/dots/underscores/hyphens,
 * starting and ending with a letter or number. A leading "@" is accepted and stripped.
 */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^@/, ""))
  .refine(
    (value) => /^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$/.test(value),
    "must be 3–30 lowercase letters, numbers, dots, underscores or hyphens, starting and ending with a letter or number",
  );

export const uuidSchema = z.string().uuid("must be a UUID");

export const isoDateTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/, "must be an ISO-8601 timestamp");

export const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const statusFilterSchema = z.object({
  status: z.string().min(1).max(40).optional(),
});

// ---------------------------------------------------------------------------
// Zod → JSON Schema (for Fastify validation + Swagger documentation)
// ---------------------------------------------------------------------------

/** Converts a Zod schema to a plain JSON Schema usable by Fastify / OpenAPI. */
export function toJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const json = zodToJsonSchema(schema, { $refStrategy: "none" }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

/** Parses untrusted input with a Zod schema or throws a 400 BadRequestError. */
export function parseInput<TSchema extends z.ZodTypeAny>(schema: TSchema, value: unknown): z.output<TSchema> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestError(
      "Request validation failed",
      parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    );
  }
  return parsed.data;
}

/** Builds the Fastify `schema` block for a route from Zod schemas. */
export function routeSchema(parts: {
  tags?: string[];
  summary?: string;
  description?: string;
  security?: Array<Record<string, string[]>>;
  params?: z.ZodTypeAny;
  querystring?: z.ZodTypeAny;
  body?: z.ZodTypeAny;
}): Record<string, unknown> {
  const { tags, summary, description, security, params, querystring, body } = parts;
  const schema: Record<string, unknown> = {};
  if (tags) schema.tags = tags;
  if (summary) schema.summary = summary;
  if (description) schema.description = description;
  if (security) schema.security = security;
  if (params) schema.params = toJsonSchema(params);
  if (querystring) schema.querystring = toJsonSchema(querystring);
  if (body) schema.body = toJsonSchema(body);
  return schema;
}

export const bearerSecurity: Array<Record<string, string[]>> = [{ bearerAuth: [] }];
