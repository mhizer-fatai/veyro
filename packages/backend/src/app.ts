import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { env } from "./config/env.js";
import { relayerConfigFromEnv } from "./config/relayer.js";
import { appDb } from "./db/pool.js";
import type { Db } from "./db/types.js";
import { PgAuthStore, type AuthStore } from "./auth/store.js";
import { registerErrorHandlers } from "./middleware/error-handler.js";
import { createServices } from "./services/index.js";
import { createViemRelayerChain } from "./services/relayer-chain.js";
import type { RelayerChain, RelayerConfig } from "./services/relayer.js";
import type { ResolvedRateLimits, RouteContext } from "./routes/context.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./auth/routes.js";
import { organizationRoutes } from "./routes/organizations.js";
import { employeeRoutes, vendorRoutes } from "./routes/directories.js";
import { payrollRoutes } from "./routes/payroll.js";
import { invoiceRoutes } from "./routes/invoices.js";
import { approvalRoutes } from "./routes/approvals.js";
import {
  auditLogRoutes,
  auditorRoutes,
  disclosureRoutes,
  orgComplianceRoutes,
} from "./routes/compliance.js";
import { meRoutes } from "./routes/me.js";
import { relayerRoutes } from "./routes/relayer.js";

export interface RateLimitOverrides {
  authNonceMax?: number;
  relayerGasMax?: number;
  timeWindow?: number | string;
}

export interface BuildAppOptions {
  /** Override the database (tests pass an in-memory PGlite handle). Defaults to the Neon pool. */
  db?: Db;
  /** Override the auth persistence layer (tests pass `new PgAuthStore(pgliteDb)`). */
  authStore?: AuthStore;
  /** Override the Gas Station relayer chain (tests pass a fake; `null` disables the relayer). */
  relayerChain?: RelayerChain | null;
  /** Override the Gas Station relayer limits. */
  relayerConfig?: RelayerConfig;
  /** Override default per-IP rate limits (tests raise them). */
  rateLimits?: RateLimitOverrides;
}

/**
 * Builds the Fastify application. Kept side-effect-light so tests can use `app.inject()`.
 */
export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: env.NODE_ENV === "test" ? false : { level: "info" },
    // E2EE invoice attachments allow up to 5 MiB of ciphertext; base64 + JSON overhead needs ~7 MiB.
    bodyLimit: 8 * 1024 * 1024,
  });

  const db = options.db ?? appDb;
  const authStore = options.authStore ?? new PgAuthStore(db);
  const relayerConfig = options.relayerConfig ?? relayerConfigFromEnv();
  const relayerChain =
    options.relayerChain !== undefined
      ? options.relayerChain
      : env.RELAYER_ENABLED
        ? createViemRelayerChain()
        : null;

  const services = createServices(db, { relayerChain, relayerConfig });

  const rateLimits: ResolvedRateLimits = {
    authNonce: {
      max: options.rateLimits?.authNonceMax ?? 30,
      timeWindow: options.rateLimits?.timeWindow ?? "1 minute",
    },
    relayerGas: {
      max: options.rateLimits?.relayerGasMax ?? 6,
      timeWindow: options.rateLimits?.timeWindow ?? "1 minute",
    },
  };
  const ctx: RouteContext = { db, services, rateLimits };

  await app.register(cors, {
    origin: env.CORS_ORIGIN === "*" ? true : env.CORS_ORIGIN.split(",").map((s) => s.trim()),
    methods: ["GET", "HEAD", "POST", "PATCH", "DELETE"], // the default leaves out PATCH and DELETE, so a browser could not call them
  });

  await app.register(rateLimit, { global: false });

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
        { name: "organizations", description: "Organizations, members and RBAC" },
        { name: "directories", description: "Employee and vendor directories (off-chain PII)" },
        { name: "payroll", description: "Confidential payroll runs, Maker-Checker, budget proofs" },
        { name: "invoices", description: "Confidential invoice-to-pay and batch settlement" },
        { name: "approvals", description: "Maker-Checker approval inbox and decisions" },
        { name: "compliance", description: "Approved auditors and per-record auditor ACL grants" },
        { name: "disclosures", description: "Time-boxed selective disclosure grants" },
        { name: "audit", description: "Append-only organization audit log" },
        { name: "me", description: "Wallet-scoped employee & vendor views" },
        { name: "relayer", description: "Gas Station tBNB relayer" },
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

  registerErrorHandlers(app);

  await app.register(healthRoutes, { prefix: "/api/v1", db });
  await app.register(authRoutes, { prefix: "/api/v1/auth", store: authStore, rateLimit: rateLimits.authNonce });

  await app.register(organizationRoutes, { prefix: "/api/v1/orgs", ctx });
  await app.register(employeeRoutes, { prefix: "/api/v1/orgs/:orgId/employees", ctx });
  await app.register(vendorRoutes, { prefix: "/api/v1/orgs/:orgId/vendors", ctx });
  await app.register(payrollRoutes, { prefix: "/api/v1/orgs/:orgId/payroll-runs", ctx });
  await app.register(invoiceRoutes, { prefix: "/api/v1/orgs/:orgId/invoices", ctx });
  await app.register(approvalRoutes, { prefix: "/api/v1/orgs/:orgId/approvals", ctx });
  await app.register(auditorRoutes, { prefix: "/api/v1/orgs/:orgId/auditors", ctx });
  await app.register(orgComplianceRoutes, { prefix: "/api/v1/orgs/:orgId", ctx });
  await app.register(disclosureRoutes, { prefix: "/api/v1/orgs/:orgId/disclosures", ctx });
  await app.register(auditLogRoutes, { prefix: "/api/v1/orgs/:orgId/audit-log", ctx });
  await app.register(meRoutes, { prefix: "/api/v1/me", ctx });
  await app.register(relayerRoutes, { prefix: "/api/v1/relayer", ctx });

  return app;
}
