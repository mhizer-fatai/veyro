import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import { ServiceUnavailableError, TooManyRequestsError, UpstreamError } from "../errors.js";
import * as relayerRepo from "../repositories/relayer.js";
import type { GasDripRecord } from "../repositories/relayer.js";
import { lockUserRow } from "../repositories/organizations.js";
import { insertAuditLog } from "../repositories/audit.js";

/** Minimal chain interface so tests can use a fake relayer / RPC. */
export interface RelayerChain {
  readonly relayerAddress: string;
  getBalance(address: string): Promise<bigint>;
  sendDrip(to: string, amountWei: bigint): Promise<string>;
}

export interface RelayerConfig {
  enabled: boolean;
  chainId: number;
  dripWei: bigint;
  minBalanceWei: bigint;
  dailyBudgetWei: bigint;
  cooldownSeconds: number;
}

export type DripResult =
  | { status: "sufficient"; balanceWei: string }
  | { status: "sent"; drip: GasDripRecord };

export interface RelayerStatus {
  enabled: boolean;
  chainId: number;
  dripWei: string;
  minBalanceWei: string;
  dailyBudgetWei: string;
  cooldownSeconds: number;
  relayerAddress: string | null;
  relayerBalanceWei: string | null;
  lastDrip: GasDripRecord | null;
  nextEligibleAt: string | null;
}

function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function createRelayerService(deps: { db: Db; chain: RelayerChain | null; config: RelayerConfig }) {
  const { db, chain, config } = deps;

  return {
    async getStatus(actor: AuthContext): Promise<RelayerStatus> {
      const lastDrip = await relayerRepo.getLastDrip(db, actor.walletAddress);
      let relayerBalanceWei: string | null = null;
      if (chain) {
        try {
          relayerBalanceWei = (await chain.getBalance(chain.relayerAddress)).toString();
        } catch {
          relayerBalanceWei = null;
        }
      }
      let nextEligibleAt: string | null = null;
      if (lastDrip && lastDrip.status !== "FAILED") {
        const eligibleAt = new Date(lastDrip.createdAt).getTime() + config.cooldownSeconds * 1000;
        nextEligibleAt = new Date(Math.max(eligibleAt, Date.now())).toISOString();
      }
      return {
        enabled: config.enabled && chain !== null,
        chainId: config.chainId,
        dripWei: config.dripWei.toString(),
        minBalanceWei: config.minBalanceWei.toString(),
        dailyBudgetWei: config.dailyBudgetWei.toString(),
        cooldownSeconds: config.cooldownSeconds,
        relayerAddress: chain?.relayerAddress ?? null,
        relayerBalanceWei,
        lastDrip,
        nextEligibleAt,
      };
    },

    async requestDrip(actor: AuthContext, meta: { ipHash?: string | null; reason?: string } = {}): Promise<DripResult> {
      if (!config.enabled || !chain) {
        throw new ServiceUnavailableError("Gas Station relayer is disabled", "relayer_disabled");
      }

      let walletBalance: bigint;
      try {
        walletBalance = await chain.getBalance(actor.walletAddress);
      } catch {
        throw new UpstreamError("Unable to read wallet balance from the BSC RPC");
      }
      if (walletBalance >= config.minBalanceWei) {
        return { status: "sufficient", balanceWei: walletBalance.toString() };
      }

      let relayerBalance: bigint;
      try {
        relayerBalance = await chain.getBalance(chain.relayerAddress);
      } catch {
        throw new UpstreamError("Unable to read relayer balance from the BSC RPC");
      }
      if (relayerBalance < config.dripWei) {
        throw new ServiceUnavailableError("Gas Station relayer wallet is underfunded", "relayer_underfunded");
      }

      // Checks + PENDING row are serialised per user via a row lock on the users table.
      const pending = await db.transaction(async (tx) => {
        await lockUserRow(tx, actor.userId);

        const last = await relayerRepo.getLastActiveDrip(tx, actor.walletAddress);
        const now = Date.now();
        if (last) {
          const eligibleAt = new Date(last.createdAt).getTime() + config.cooldownSeconds * 1000;
          if (eligibleAt > now) {
            throw new TooManyRequestsError("Gas drip cooldown is active — try again later", {
              nextEligibleAt: new Date(eligibleAt).toISOString(),
              retryAfterSeconds: Math.ceil((eligibleAt - now) / 1000),
            });
          }
        }

        const spent = BigInt(await relayerRepo.sumDripsSince(tx, startOfUtcDay(new Date(now))));
        if (spent + config.dripWei > config.dailyBudgetWei) {
          throw new TooManyRequestsError("Daily Gas Station budget is exhausted", {
            dailyBudgetWei: config.dailyBudgetWei.toString(),
            spentWei: spent.toString(),
          });
        }

        const drip = await relayerRepo.insertDrip(tx, {
          walletAddress: actor.walletAddress,
          amountWei: config.dripWei.toString(),
          reason: meta.reason ?? "signup",
          ipHash: meta.ipHash ?? null,
        });
        await insertAuditLog(tx, {
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "GAS_DRIP_REQUESTED",
          entityType: "GAS_DRIP",
          entityId: drip.id,
          metadata: { amountWei: drip.amountWei, reason: drip.reason },
        });
        return drip;
      });

      try {
        const txHash = await chain.sendDrip(actor.walletAddress, config.dripWei);
        const updated = await relayerRepo.updateDrip(db, pending.id, { status: "SENT", txHash });
        await insertAuditLog(db, {
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "GAS_DRIP_SENT",
          entityType: "GAS_DRIP",
          entityId: pending.id,
          metadata: { txHash, amountWei: pending.amountWei },
        });
        return { status: "sent", drip: updated ?? { ...pending, status: "SENT", txHash } };
      } catch (err) {
        const message = (err as Error).message ?? "unknown error";
        await relayerRepo.updateDrip(db, pending.id, { status: "FAILED" }).catch(() => undefined);
        await insertAuditLog(db, {
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "GAS_DRIP_FAILED",
          entityType: "GAS_DRIP",
          entityId: pending.id,
          metadata: { error: message.slice(0, 200) },
        }).catch(() => undefined);
        throw new UpstreamError("Failed to send the tBNB gas drip");
      }
    },
  };
}

export type RelayerService = ReturnType<typeof createRelayerService>;
