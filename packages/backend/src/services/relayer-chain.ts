import { createPublicClient, createWalletClient, http, parseGwei, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { env } from "../config/env.js";
import type { RelayerChain } from "./relayer.js";
import { chainTransport } from "./rpc.js";

/** BSC testnet legacy gas price used for drips (0.1 gwei txs can get stuck). */
const DRIP_GAS_PRICE = parseGwei("1");

/**
 * viem-backed Gas Station relayer. Returns null when no valid private key is configured.
 * The relayer wallet ONLY holds testnet tBNB — never user funds.
 */
export function createViemRelayerChain(
  url?: string,
  privateKey: string = env.RELAYER_PRIVATE_KEY,
): RelayerChain | null {
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) return null;
  const account = privateKeyToAccount(privateKey as Hex);
  const transport = url ? http(url) : chainTransport();
  const publicClient = createPublicClient({ chain: bscTestnet, transport });
  const walletClient = createWalletClient({ account, chain: bscTestnet, transport });

  return {
    relayerAddress: account.address.toLowerCase(),
    async getBalance(address: string): Promise<bigint> {
      return publicClient.getBalance({ address: address as Hex });
    },
    async sendDrip(to: string, amountWei: bigint): Promise<string> {
      const hash = await walletClient.sendTransaction({
        to: to as Hex,
        value: amountWei,
        gasPrice: DRIP_GAS_PRICE,
      });
      return hash.toLowerCase();
    },
  };
}
