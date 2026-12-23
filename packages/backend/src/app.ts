import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { env } from "./config/env.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./auth/routes.js";
import { PgAuthStore, type AuthStore } from "./auth/store.js";

export interface BuildAppOptions {
  /** Override the auth persistence layer (tests use MemoryAuthStore). */
  authStore?: AuthStore;
}

/**
 * Builds the Fastify application. Kept side-effect-light so tests can use `app.inject()`.
 */
export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: env.NODE_ENV === "test" ? false : { level: "info" },
  });

  const authStore = options.authStore ?? new PgAuthStore();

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
      tags: [
        { name: "system", description: "Health & diagnostics" },
        { name: "auth", description: "SIWE sign-in, nonces, session JWTs" },
      ],
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        },
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: "/docs",
  });

  await app.register(healthRoutes, { prefix: "/api/v1" });
  await app.register(authRoutes, { prefix: "/api/v1/auth", store: authStore });

  return app;
}
