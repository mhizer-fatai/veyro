import deployment from "../../../contracts/deployments/97.json";

/** Contract addresses and explorer links. Kept apart from chain.ts, so the landing page does not load the wallet and encryption code. */
export const VEYRO_VAULTS = deployment.veyroVaults as `0x${string}`;
export const USDC = deployment.underlyingToken as `0x${string}`;
export const CUSDC = deployment.confidentialToken as `0x${string}`;

const explorer = deployment.links.explorer;
export const txUrl = (hash: string) => `${explorer}/tx/${hash}`;
export const addressUrl = (address: string) => `${explorer}/address/${address}`;

/** Official BNB Chain testnet faucet: free test BNB for network fees. */
export const BNB_FAUCET_URL = "https://www.bnbchain.org/en/testnet-faucet";
