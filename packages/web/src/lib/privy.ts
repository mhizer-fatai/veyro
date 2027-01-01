import type { PrivyClientConfig } from "@privy-io/react-auth";
import { bscTestnet } from "viem/chains";

// Build-time variables: all three are visible in the JavaScript bundle. Privy app IDs are public;
// restrict the Pimlico key to Veyro's domains in the Pimlico dashboard.
const setting = (value: string | undefined) => String(value ?? "").trim();

/** Privy app ID. When set, people sign in through Privy with a passkey, which creates their wallet. */
export const PRIVY_APP_ID = setting(import.meta.env.VITE_PRIVY_APP_ID);
/** Pimlico API key. When set with a Privy app ID, the passkey wallet's network fees are sponsored on BNB testnet. */
export const PIMLICO_API_KEY = setting(import.meta.env.VITE_PIMLICO_API_KEY);
/** Optional Pimlico sponsorship policy that caps what the app sponsors. */
export const PIMLICO_POLICY_ID = setting(import.meta.env.VITE_PIMLICO_SPONSORSHIP_POLICY_ID);

export const PRIVY_LOGIN = PRIVY_APP_ID.length > 0;
export const SPONSORED_GAS = PRIVY_LOGIN && PIMLICO_API_KEY.length > 0;

/**
 * Privy settings, passkey only (no email, socials or external wallets): a passkey creates a Privy
 * embedded wallet on BNB testnet. Its key lives in Privy, so only it can sign the EIP-7702
 * authorization that lets the Pimlico paymaster sponsor its network fees. Confirmations stay
 * inside Veyro's own screens.
 */
export const privyConfig: PrivyClientConfig = {
  defaultChain: bscTestnet,
  supportedChains: [bscTestnet],
  loginMethods: ["passkey"],
  embeddedWallets: {
    ethereum: { createOnLogin: "all-users" },
    showWalletUIs: false,
  },
  appearance: {
    theme: "light",
    accentColor: "#1F6F5C",
  },
};
