import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { env, relayerEnabled } from "./config/env.js";
import { isAllowedOrigin } from "./config/deployment.js";
import { relayerConfigFromEnv } from "./config/relayer.js";
import { appDb } from "./db/pool.js";
import type { Db } from "./db/types.js";
import { PgAuthStore, type AuthStore } from "./auth/store.js";
import { registerErrorHandlers } from "./middleware/error-handler.js";
import { loggerOptions } from "./http/logging.js";
import { createServices } from "./services/index.js";
import { createViemChainVerifier, type ChainVerifier } from "./services/chain-verifier.js";
import { createViemRelayerChain } from "./services/relayer-chain.js";
import type { RelayerChain, RelayerConfig } from "./services/relayer.js";
import type { ResolvedRateLimits, RouteContext } from "./routes/context.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./auth/routes.js";
import { organizationRoutes } from "./routes/organizations.js";
import { employeeRoutes, vendorRoutes } from "./routes/directories.js";
import { payrollRoutes } from "./routes/payroll.js";
import { invoiceRoutes } from "./routes/invoices.js";
import { getPaidRoutes } from "./routes/get-paid.js";
import { claimRoutes } from "./routes/claims.js";
import { meRoutes } from "./routes/me.js";
import { publicRoutes } from "./routes/public.js";
import { relayerRoutes } from "./routes/relayer.js";

export interface RateLimitOverrides {
  authNonceMax?: number;
  relayerGasMax?: number;
  claimMax?: number;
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
  /** Override on-chain transaction verification (tests pass a scripted fake). */
  chainVerifier?: ChainVerifier;
}

/**
 * Builds the Fastify application. Kept side-effect-light so tests can use `app.inject()`.
 */
export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions(env.NODE_ENV),
    // The hosted backend sits behind its host's proxy (Render): the real client address arrives
    // in X-Forwarded-For, and the per-address rate limits on sign-in and the Gas Station must see
    // it — otherwise every visitor would share one bucket.
    trustProxy: true,
    // E2EE invoice attachments allow up to 5 MiB of ciphertext; base64 + JSON overhead needs ~7 MiB.
    bodyLimit: 8 * 1024 * 1024,
  });

  const db = options.db ?? appDb;
  const authStore = options.authStore ?? new PgAuthStore(db);
  const relayerConfig = options.relayerConfig ?? relayerConfigFromEnv();
  const relayerChain =
    options.relayerChain !== undefined
      ? options.relayerChain
      : relayerEnabled
        ? createViemRelayerChain()
        : null;

  // Every submitted transaction hash is checked against BNB Smart Chain receipts and the
  // business vault's own events (tests pass their own verifier).
  const chainVerifier = options.chainVerifier ?? createViemChainVerifier();

  const services = createServices(db, { relayerChain, relayerConfig, chainVerifier });

  const rateLimits: ResolvedRateLimits = {
    authNonce: {
      max: options.rateLimits?.authNonceMax ?? 30,
      timeWindow: options.rateLimits?.timeWindow ?? "1 minute",
    },
    relayerGas: {
      max: options.rateLimits?.relayerGasMax ?? 6,
      timeWindow: options.rateLimits?.timeWindow ?? "1 minute",
    },
    claim: {
      max: options.rateLimits?.claimMax ?? 10,
      timeWindow: options.rateLimits?.timeWindow ?? "1 minute",
    },
  };
  const ctx: RouteContext = { db, services, rateLimits };

  await app.register(cors, {
    // The public website (config/deployment.ts WEB_ORIGIN) in production; any page on a local machine.
    origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
    methods: ["GET", "HEAD", "POST", "PATCH", "DELETE"], // the default leaves out PATCH and DELETE, so a browser could not call them
  });

  await app.register(rateLimit, { global: false });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "Veyro API",
        version: "2.0.0",
        description:
          "Zero-plaintext backend for Veyro — private payroll and B2B payments on BNB Smart Chain (Zama FHEVM + ERC-7984). Two account types: Business (owner-only) and Employee. Stores workflow metadata, directories and ciphertext handles only — never plaintext monetary amounts.",
      },
      tags: [
        { name: "system", description: "Health & diagnostics" },
        { name: "auth", description: "SIWE sign-in, nonces, session JWTs" },
        { name: "organizations", description: "Business workspaces (owner-only) and business username" },
        { name: "directories", description: "Employees (by @username) and business partners (by business username)" },
        { name: "payroll", description: "Confidential payroll runs, owner Review & confirm, 1-bit budget proof" },
        { name: "invoices", description: "B2B bills, confirmation, payment and batch settlement" },
        { name: "get-paid", description: "Incoming bills other businesses have sent to this business" },
        { name: "claims", description: "Employee invite-token claims (wallet binding)" },
        { name: "me", description: "Wallet-scoped employee views (payslips, employments)" },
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
  await app.register(getPaidRoutes, { prefix: "/api/v1/orgs/:orgId/get-paid", ctx });
  await app.register(claimRoutes, { prefix: "/api/v1/claims", ctx });
  await app.register(meRoutes, { prefix: "/api/v1/me", ctx });
  await app.register(relayerRoutes, { prefix: "/api/v1/relayer", ctx });
  await app.register(publicRoutes, { prefix: "/api/v1/public", ctx });

  return app;
}
