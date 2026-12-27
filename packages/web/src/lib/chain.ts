import { bscTestnet as fheChain } from "@zama-fhe/sdk/chains";
import { memoryStorage } from "@zama-fhe/sdk";
import { web } from "@zama-fhe/sdk/web";
import { createConfig as createZamaConfig } from "@zama-fhe/react-sdk/wagmi";
import type { Address } from "viem";
import { bscTestnet } from "viem/chains";
import { createConfig, http, injected } from "wagmi";
import deployment from "../../../contracts/deployments/97.json";

const rpcUrl = import.meta.env.VITE_BSC_RPC_URL || "https://bsc-testnet-rpc.publicnode.com";

export const CHAIN_ID = bscTestnet.id;
export { CUSDC, USDC, VEYRO_VAULTS } from "./links";
/** Every business vault is created after VeyroVaults itself, so its logs start here. */
export const VEYRO_VAULTS_BLOCK = BigInt(deployment.blocks.veyroVaults);
export const FHE_ACL = fheChain.aclContractAddress as Address;

export const wagmiConfig = createConfig({
  chains: [bscTestnet],
  connectors: [injected()],
  transports: { [bscTestnet.id]: http(rpcUrl) },
});

export const zamaConfig = createZamaConfig({
  chains: [{ ...fheChain, network: rpcUrl }],
  wagmiConfig,
  relayers: { [fheChain.id]: web() },
  // Keys and decrypted amounts stay in this tab's memory. Nothing is written to disk.
  storage: memoryStorage,
  permitStorage: memoryStorage,
  permitTTL: 1,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
