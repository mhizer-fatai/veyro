/**
 * Deterministic test environment. Imported first by the test harness so that `config/env.ts`
 * validates against safe secrets and never touches Neon or a real relayer, even when
 * `packages/backend/.env` exists. Everything else (chain, contracts, limits) is in
 * config/deployment.ts.
 */
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://veyro:veyro@localhost:5432/veyro_test";
process.env.JWT_SECRET = "test-secret-that-is-definitely-at-least-32-chars";
process.env.RELAYER_PRIVATE_KEY = "";
process.env.BSC_TESTNET_RPC_URL = "";
