import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { env } from "./config/env.js";
import { healthRoutes } from "./routes/health.js";

/**
 * Builds the Fastify application. Kept side-effect-light so tests can use `app.inject()`.
 */
export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: env.NODE_ENV === "test" ? false : { level: "info" },
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN === "*" ? true : env.CORS_ORIGIN.split(",").map((s) => s.trim()),
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "Veyro API",
        version: "1.0.0",
        description:
          "Zero-plaintext operational backend for Veyro — confidential B2B payments, accounts payable and payroll on BNB Smart Chain (Zama FHEVM + ERC-7984). Stores workflow metadata, RBAC, directories and ciphertext handles only — never plaintext monetary amounts.",
      },
      tags: [{ name: "system", description: "Health & diagnostics" }],
    },
  });

  await app.register(swaggerUi, {
    routePrefix: "/docs",
  });

  await app.register(healthRoutes, { prefix: "/api/v1" });

  return app;
}
