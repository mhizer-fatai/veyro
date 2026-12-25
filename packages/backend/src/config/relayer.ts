import { env } from "./env.js";
import type { RelayerConfig } from "../services/relayer.js";

/** Builds the Gas Station relayer config from validated env vars. */
export function relayerConfigFromEnv(): RelayerConfig {
  return {
    enabled: env.RELAYER_ENABLED,
    chainId: env.CHAIN_ID,
    dripWei: BigInt(env.RELAYER_DRIP_WEI),
    minBalanceWei: BigInt(env.RELAYER_MIN_BALANCE_WEI),
    dailyBudgetWei: BigInt(env.RELAYER_DAILY_BUDGET_WEI),
    cooldownSeconds: env.RELAYER_COOLDOWN_SECONDS,
  };
}
