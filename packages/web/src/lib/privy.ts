import type { PrivyClientConfig } from "@privy-io/react-auth";
import { bscTestnet } from "viem/chains";

// Build-time variables: all three are visible in the JavaScript bundle. Privy app IDs are public;
// restrict the Pimlico key to Veyro's domains in the Pimlico dashboard, and use a fresh key made
// for Veyro (never an old key shared with another app).
const setting = (value: string | undefined) => String(value ?? "").trim();

export type SponsorshipSettings = { privyAppId: string; pimlicoApiKey: string; pimlicoPolicyId: string };

/**
 * Sponsored fees are on only with all three settings. The sponsorship policy is what caps
 * spending (per user/day, contract and selector allowlists), so a key without a policy must
 * never sponsor: the wallet then pays its own test BNB instead of uncapped sponsorship.
 */
export function resolveSponsorship(settings: SponsorshipSettings): { sponsored: boolean; configError: string | null } {
  const privy = settings.privyAppId.length > 0;
  const key = settings.pimlicoApiKey.length > 0;
  const policy = settings.pimlicoPolicyId.length > 0;
  if (privy && key && policy) return { sponsored: true, configError: null };
  if (privy && key && !policy)
    return { sponsored: false, configError: "Fee sponsorship is off: VITE_PIMLICO_SPONSORSHIP_POLICY_ID is missing, so Veyro will not sponsor uncapped fees. This wallet pays its own test BNB until the policy is set." };
  if (privy && !key && policy)
    return { sponsored: false, configError: "Fee sponsorship is off: VITE_PIMLICO_API_KEY is missing. This wallet pays its own test BNB until it is set." };
  return { sponsored: false, configError: null };
}

/** Privy app ID. When set, people sign in through Privy with a passkey, which creates their wallet. */
export const PRIVY_APP_ID = setting(import.meta.env.VITE_PRIVY_APP_ID);
/** Pimlico API key. Sponsorship also requires the policy ID below; a key alone never sponsors. */
export const PIMLICO_API_KEY = setting(import.meta.env.VITE_PIMLICO_API_KEY);
/** Required Pimlico sponsorship policy that caps what the app sponsors. */
export const PIMLICO_POLICY_ID = setting(import.meta.env.VITE_PIMLICO_SPONSORSHIP_POLICY_ID);

export const PRIVY_LOGIN = PRIVY_APP_ID.length > 0;
const sponsorship = resolveSponsorship({ privyAppId: PRIVY_APP_ID, pimlicoApiKey: PIMLICO_API_KEY, pimlicoPolicyId: PIMLICO_POLICY_ID });
export const SPONSORED_GAS = sponsorship.sponsored;
/** Set when sponsorship was meant to be on but is unsafe/incomplete; shown instead of silently sponsoring. */
export const SPONSORSHIP_CONFIG_ERROR = sponsorship.configError;

/**
 * Privy settings: passkey first (it creates the embedded wallet whose fees are sponsored),
 * with an external browser wallet as a secondary way in, so existing wallet owners are not
 * locked out and there is a path in if passkeys are unavailable. An external-wallet login
 * does not create an embedded wallet (`users-without-wallets`), so the address the person
 * connected stays the account. Confirmations stay inside Veyro's own screens.
 */
export const privyConfig: PrivyClientConfig = {
  defaultChain: bscTestnet,
  supportedChains: [bscTestnet],
  loginMethods: ["passkey", "wallet"],
  embeddedWallets: {
    ethereum: { createOnLogin: "users-without-wallets" },
    showWalletUIs: false,
  },
  appearance: {
    theme: "light",
    accentColor: "#1F6F5C",
  },
};
