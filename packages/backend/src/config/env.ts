import "dotenv/config";
import { z } from "zod";
import { RPC_URL } from "./deployment.js";

/**
 * Environment variables are for secrets only (plus what the host itself sets: PORT, HOST, NODE_ENV).
 * Everything about the deployment — chain, contract addresses, relayer limits, indexer, session
 * lengths and the website origin — is written in config/deployment.ts.
 */
const envSchema = z
  .object({
    // Set by the host / platform; the defaults are fine for a local machine.
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    HOST: z.string().default("0.0.0.0"),

    // Secrets
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
    /** A dedicated RPC URL (may carry an API key). When empty, the public RPC from deployment.ts is used. */
    BSC_TESTNET_RPC_URL: z.string().optional().default(""),
    /** Gas Station relayer wallet (testnet tBNB only, never user funds). The relayer runs when this is set. */
    RELAYER_PRIVATE_KEY: z.string().optional().default(""),
  })
  .superRefine((value, ctx) => {
    if (value.BSC_TESTNET_RPC_URL !== "" && !z.string().url().safeParse(value.BSC_TESTNET_RPC_URL).success) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["BSC_TESTNET_RPC_URL"], message: "BSC_TESTNET_RPC_URL must be a URL when set" });
    }
    if (value.RELAYER_PRIVATE_KEY !== "" && !/^0x[0-9a-fA-F]{64}$/.test(value.RELAYER_PRIVATE_KEY)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["RELAYER_PRIVATE_KEY"],
        message: "RELAYER_PRIVATE_KEY must be a 32-byte hex private key when set",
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

/** RPC used for chain reads: the keyed one from the environment when set, the public one otherwise. */
export const rpcUrl: string = env.BSC_TESTNET_RPC_URL || RPC_URL;

/** True when a relayer wallet key is configured (Gas Station on). */
export const relayerEnabled: boolean = env.RELAYER_PRIVATE_KEY !== "";
