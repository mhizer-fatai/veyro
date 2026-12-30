import { CHAIN_ID, RELAYER } from "./deployment.js";
import { relayerEnabled } from "./env.js";
import type { RelayerConfig } from "../services/relayer.js";

/** Builds the Gas Station relayer config. It runs whenever a relayer wallet key is set in the environment. */
export function relayerConfigFromEnv(): RelayerConfig {
  return {
    enabled: relayerEnabled,
    chainId: CHAIN_ID,
    dripWei: RELAYER.dripWei,
    minBalanceWei: RELAYER.minBalanceWei,
    dailyBudgetWei: RELAYER.dailyBudgetWei,
    cooldownSeconds: RELAYER.cooldownSeconds,
  };
}
