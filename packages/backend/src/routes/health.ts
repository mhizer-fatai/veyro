import type { FastifyInstance } from "fastify";
import { pool } from "../db/pool.js";
import { env } from "../config/env.js";

export async function healthRoutes(app: FastifyInstance) {
  app.get(
    "/health",
    {
      schema: {
        tags: ["system"],
        summary: "Liveness probe",
        response: {
          200: {
            type: "object",
            properties: {
              status: { type: "string" },
              service: { type: "string" },
              chainId: { type: "number" },
              timestamp: { type: "string" },
            },
          },
        },
      },
    },
    async () => ({
      status: "ok",
      service: "veyro-backend",
      chainId: env.CHAIN_ID,
      timestamp: new Date().toISOString(),
    }),
  );

  app.get(
    "/health/db",
    {
      schema: {
        tags: ["system"],
        summary: "PostgreSQL connectivity probe",
        response: {
          200: {
            type: "object",
            properties: { status: { type: "string" }, database: { type: "boolean" } },
          },
          503: {
            type: "object",
            properties: { status: { type: "string" }, database: { type: "boolean" } },
          },
        },
      },
    },
    async (_req, reply) => {
      try {
        const result = await pool.query("SELECT 1 AS ok");
        return { status: "ok", database: result.rows[0]?.ok === 1 };
      } catch {
        reply.code(503);
        return { status: "degraded", database: false };
      }
    },
  );
}
