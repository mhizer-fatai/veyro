import type { Db } from "../db/types.js";
import type { Services } from "../services/index.js";

export interface RateLimitSetting {
  max: number;
  timeWindow: number | string;
}

export interface ResolvedRateLimits {
  authNonce: RateLimitSetting;
  relayerGas: RateLimitSetting;
  claim: RateLimitSetting;
}

/** Shared dependencies handed to every route plugin. */
export interface RouteContext {
  db: Db;
  services: Services;
  rateLimits: ResolvedRateLimits;
}
