import "dotenv/config";
import { z } from "zod";

/** Coerces "true"/"false" env strings properly (z.coerce.boolean() treats "false" as true). */
const envBool = (fallback: boolean) =>
  z
    .preprocess((value) => {
      if (typeof value === "boolean") return value;
      if (typeof value === "string") return ["true", "1", "yes", "on"].includes(value.trim().toLowerCase());
      return value;
    }, z.boolean())
    .default(fallback);

const boolFromEnv = envBool(false);

const weiString = z.string().regex(/^\d+$/, "must be an unsigned integer string (wei)");

/**
 * Validated environment configuration for the Veyro backend.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    HOST: z.string().default("0.0.0.0"),
    CORS_ORIGIN: z.string().default("*"),

    // Zero-plaintext PostgreSQL (Neon)
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

    // Auth
    JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
    JWT_TTL_SECONDS: z.coerce.number().int().positive().default(28_800),
    SIWE_DOMAIN: z.string().default("localhost:5173"),
    SIWE_URI: z.string().default("http://localhost:5173"),
    SIWE_NONCE_TTL_SECONDS: z.coerce.number().int().positive().default(300),

    // Chain
    CHAIN_ID: z.coerce.number().int().positive().default(97),
    BSC_TESTNET_RPC_URL: z.string().url().default("https://bsc-testnet-rpc.publicnode.com"),
    /** Verify submitted transaction hashes against chain receipts + business vault events. */
    CHAIN_VERIFY: envBool(true),

    // On-chain addresses (see packages/contracts/deployments/97.json)
    /** VeyroVaults — issues one payroll vault + one bills vault per business wallet. */
    VEYRO_VAULTS_ADDRESS: z.string().optional().default(""),
    VEYRO_VAULTS_START_BLOCK: z.coerce.number().int().nonnegative().default(0),
    CONFIDENTIAL_TOKEN_ADDRESS: z.string().optional().default("0xbD875FBC6048461f703691793049Da082CeF9e78"),
    WRAPPER_REGISTRY_ADDRESS: z.string().optional().default("0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43"),
    UNDERLYING_TOKEN_ADDRESS: z.string().optional().default("0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC"),

    // Gas Station relayer (testnet tBNB only — never holds user funds)
    RELAYER_ENABLED: boolFromEnv,
    RELAYER_PRIVATE_KEY: z.string().optional().default(""),
    RELAYER_DRIP_WEI: weiString.default("20000000000000000"), // 0.02 tBNB
    RELAYER_MIN_BALANCE_WEI: weiString.default("5000000000000000"), // 0.005 tBNB
    RELAYER_DAILY_BUDGET_WEI: weiString.default("200000000000000000"), // 0.2 tBNB
    RELAYER_COOLDOWN_SECONDS: z.coerce.number().int().positive().default(86_400),

    // Indexer: watches VeyroVaults for new business vaults, then watches each vault it issued
    INDEXER_ENABLED: boolFromEnv,
    INDEXER_POLL_MS: z.coerce.number().int().positive().default(4000),
    INDEXER_START_BLOCK: z.coerce.number().int().nonnegative().default(0),
  })
  .superRefine((value, ctx) => {
    if (value.RELAYER_ENABLED && !/^0x[0-9a-fA-F]{64}$/.test(value.RELAYER_PRIVATE_KEY)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["RELAYER_PRIVATE_KEY"],
        message: "RELAYER_PRIVATE_KEY must be a 32-byte hex private key when RELAYER_ENABLED=true",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

export const env: Env = loadEnv();
