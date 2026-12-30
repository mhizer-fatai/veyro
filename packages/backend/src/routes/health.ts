import type { FastifyInstance } from "fastify";
import { appDb } from "../db/pool.js";
import type { DbExecutor } from "../db/types.js";
import { CHAIN_ID } from "../config/deployment.js";

export interface HealthRoutesOptions {
  db?: DbExecutor;
}

export async function healthRoutes(app: FastifyInstance, opts: HealthRoutesOptions = {}) {
  const db = opts.db ?? appDb;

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
      chainId: CHAIN_ID,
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
        const result = await db.query<{ ok: number }>("SELECT 1 AS ok");
        return { status: "ok", database: Number(result.rows[0]?.ok) === 1 };
      } catch {
        reply.code(503);
        return { status: "degraded", database: false };
      }
    },
  );
}
