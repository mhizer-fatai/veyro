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
export const VAULT = deployment.payrollVault as Address;
export const COMPLIANCE = deployment.complianceACL as Address;
export const USDC = deployment.underlyingToken as Address;
export const CUSDC = deployment.confidentialToken as Address;
export const DEPLOY_BLOCK = BigInt(deployment.blocks.payrollVault);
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

const explorer = bscTestnet.blockExplorers.default.url;
export const txUrl = (hash: string) => `${explorer}/tx/${hash}`;
export const addressUrl = (address: string) => `${explorer}/address/${address}`;
