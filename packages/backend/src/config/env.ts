import "dotenv/config";
import { z } from "zod";

/**
 * Validated environment configuration for the Veyro backend.
 */
const envSchema = z.object({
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
  BSC_TESTNET_RPC_URL: z.string().url().default("https://data-seed-prebsc-1-s1.bnbchain.org:8545"),

  // On-chain addresses (optional until deployed)
  PAYROLL_VAULT_ADDRESS: z.string().optional().default(""),
  INVOICE_PAY_ADDRESS: z.string().optional().default(""),
  COMPLIANCE_ACL_ADDRESS: z.string().optional().default(""),
  CONFIDENTIAL_TOKEN_ADDRESS: z.string().optional().default("0xbD875FBC6048461f703691793049Da082CeF9e78"),
  WRAPPER_REGISTRY_ADDRESS: z.string().optional().default("0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43"),

  // Indexer
  INDEXER_ENABLED: z.coerce.boolean().default(false),
  INDEXER_POLL_MS: z.coerce.number().int().positive().default(4000),
  INDEXER_START_BLOCK: z.coerce.number().int().nonnegative().default(0),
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
