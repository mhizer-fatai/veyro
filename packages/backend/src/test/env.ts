/**
 * Deterministic test environment. Imported first by the test harness so that
 * `config/env.ts` validates against safe local values and never touches Neon
 * or the live relayer, even when `packages/backend/.env` exists.
 */
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://veyro:veyro@localhost:5432/veyro_test";
process.env.JWT_SECRET = "test-secret-that-is-definitely-at-least-32-chars";
process.env.JWT_TTL_SECONDS = "28800";
process.env.SIWE_DOMAIN = "localhost:5173";
process.env.SIWE_URI = "http://localhost:5173";
process.env.SIWE_NONCE_TTL_SECONDS = "300";
process.env.CHAIN_ID = "97";
process.env.RELAYER_ENABLED = "false";
process.env.INDEXER_ENABLED = "false";
process.env.CORS_ORIGIN = "*";
