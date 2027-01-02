import { useCreateWallet, useLoginWithPasskey, usePrivy, useSign7702Authorization, useSignupWithPasskey, useWallets } from "@privy-io/react-auth";
import { useSetActiveWallet } from "@privy-io/wagmi";
import { createSmartAccountClient } from "permissionless";
import { to7702SimpleSmartAccount } from "permissionless/accounts";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { encodeFunctionData, http, type Address, type Hex, type PublicClient, type SignedAuthorization } from "viem";
import { entryPoint08Address } from "viem/account-abstraction";
import { bscTestnet } from "viem/chains";
import { useConnection, useDisconnect, usePublicClient, useWalletClient } from "wagmi";
import { CHAIN_ID } from "./chain";
import { PIMLICO_API_KEY, PIMLICO_POLICY_ID, SPONSORED_GAS } from "./privy";
import { delegationTarget, isPasskeyAddress, passkeySessionState, passkeyWallet, type SponsoredFailurePhase } from "./passkey-wallet";

/** A contract call as the pages write it: the same shape wagmi's writeContract takes. */
export type ContractCall = { address: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] };

/** The 7702 implementation permissionless uses for a Simple account (to7702SimpleSmartAccount). */
const SIMPLE_7702_ACCOUNT: Address = "0xe6Cae83BdE06E4c305530e199D7217f42808555B";

type SponsoredClient = {
  prepareUserOperation(args: {
    calls: { to: Address; data: Hex; value: bigint }[];
    callGasLimit?: bigint;
    authorization?: SignedAuthorization;
    paymasterContext: { sponsorshipPolicyId: string };
  }): Promise<unknown>;
  sendUserOperation(args: unknown): Promise<Hex>;
  waitForUserOperationReceipt(args: { hash: Hex }): Promise<{ success: boolean; receipt: { transactionHash: Hex } }>;
};

/**
 * A sponsored send that failed, with the one fact the fallback decision needs:
 * whether the user operation may already have been submitted. Only
 * "not-submitted" may fall back to paying the fee directly.
 */
export class SponsoredSendError extends Error {
  readonly phase: SponsoredFailurePhase;
  constructor(phase: SponsoredFailurePhase, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "SponsoredSendError";
    this.phase = phase;
  }
}

type WalletActions = {
  /** Creates a new passkey and a new Privy account with its embedded wallet. */
  signup: () => void;
  /** Signs in with a passkey already on this device. */
  login: () => void;
  /** True when the connected address is the passkey embedded wallet. */
  isPasskeyWallet: boolean;
  logout: () => void;
  /** A passkey prompt (or the embedded wallet creation right after a signup) is in progress. */
  busy: boolean;
  error: Error | null;
};
type Gasless = { send: (call: ContractCall, callGasLimit?: bigint) => Promise<Hex> };

const WalletActionsContext = createContext<WalletActions | null>(null);
const GaslessContext = createContext<Gasless | null>(null);

/** Passkey sign-up and sign-in (Privy). Null when the build has no Privy app ID. */
export const useWalletActions = () => useContext(WalletActionsContext);
/** Present only while a Privy login is enabled and the active wallet is the Privy embedded wallet. */
export const useSponsoredGas = () => useContext(GaslessContext);

/** Signs out of the wallet in use: the Privy session when there is one, and the wagmi connection. */
export function useLeaveWallet() {
  const actions = useWalletActions();
  const { disconnect } = useDisconnect();
  return () => {
    actions?.logout();
    disconnect();
  };
}

/**
 * The Privy side of the app: login and logout, and sponsored writes for the embedded wallet.
 * Mounted only when a Privy app ID is configured, inside PrivyProvider and the wagmi provider.
 */
export function PrivyWalletProvider({ children }: { children: ReactNode }) {
  const { user, logout, ready } = usePrivy();
  const { signupWithPasskey, state: signupState } = useSignupWithPasskey();
  const { loginWithPasskey, state: loginState } = useLoginWithPasskey();
  const { createWallet } = useCreateWallet();
  const { wallets } = useWallets();
  const { setActiveWallet } = useSetActiveWallet();
  const { address } = useConnection();
  const { disconnect } = useDisconnect();
  const { data: walletClient } = useWalletClient();
  const publicClient = usePublicClient({ chainId: CHAIN_ID });
  const { signAuthorization } = useSign7702Authorization();
  const [failure, setFailure] = useState<Error | null>(null);
  const clients = useRef(new Map<string, Promise<SponsoredClient>>());
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  // A click before Privy has finished loading is remembered and runs as soon as it is ready.
  const [intent, setIntent] = useState<"signup" | "login" | null>(null);

  useEffect(() => {
    if (!ready || !intent) return;
    setIntent(null);
    setFailure(null);
    const run = intent === "signup" ? signupWithPasskey : loginWithPasskey;
    void run().catch((error: unknown) => setFailure(error instanceof Error ? error : new Error(String(error))));
  }, [ready, intent, signupWithPasskey, loginWithPasskey]);

  // Passkey sign-up signs the user in; the embedded wallet is then created for them (once).
  // A restored session whose only wallet is an old external/browser wallet is signed out
  // with a clear message: passkey-only sign-in must never silently switch that person to a
  // newly created embedded address.
  const linkedWallets = (user?.linkedAccounts.filter((account) => account.type === "wallet") ?? []) as { address: string; walletClientType?: string }[];
  const sessionState = passkeySessionState(linkedWallets);
  const signedOutExternal = useRef<string | null>(null);
  useEffect(() => {
    try { localStorage.removeItem("veyro.walletKind"); } catch { /* private mode */ }
  }, []);
  useEffect(() => {
    if (!user || sessionState !== "external-only" || signedOutExternal.current === user.id) return;
    signedOutExternal.current = user.id;
    setFailure(new Error("Veyro now signs in with a passkey only, so that browser-wallet session was signed out. Continue with a passkey to use Veyro."));
    disconnect();
    void logout().catch(() => {});
  }, [user, sessionState, disconnect, logout]);
  useEffect(() => {
    if (!user || sessionState !== "needs-wallet" || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    createWallet()
      .catch((error: unknown) => setFailure(error instanceof Error ? error : new Error("Your wallet could not be created. Sign out and try again.")))
      .finally(() => {
        creatingRef.current = false;
        setCreating(false);
      });
  }, [user, sessionState, createWallet]);

  // Keep wagmi on the passkey embedded wallet if Privy also remembers another wallet.
  const embeddedWallet = passkeyWallet(wallets);
  useEffect(() => {
    if (!embeddedWallet || !address || embeddedWallet.address.toLowerCase() === address.toLowerCase()) return;
    void setActiveWallet(embeddedWallet).catch(() => {});
  }, [embeddedWallet, address, setActiveWallet]);

  const inFlight = (status: string) => status === "generating-challenge" || status === "awaiting-passkey" || status === "submitting-response";
  const passkeyError = signupState.status === "error" ? signupState.error : loginState.status === "error" ? loginState.error : null;
  const actions = useMemo<WalletActions>(() => ({
    signup: () => {
      setFailure(null);
      setIntent("signup");
    },
    login: () => {
      setFailure(null);
      setIntent("login");
    },
    isPasskeyWallet: isPasskeyAddress(wallets, address),
    logout: () => { void logout(); },
    busy: intent !== null || inFlight(signupState.status) || inFlight(loginState.status) || creating,
    error: failure ?? passkeyError,
  }), [intent, logout, signupState.status, loginState.status, creating, failure, passkeyError, wallets, address]);

  const embedded = embeddedWallet;
  const active = !!embedded && !!address && embedded.address.toLowerCase() === address.toLowerCase();

  const gasless = useMemo<Gasless | null>(() => {
    if (!SPONSORED_GAS || !active || !address || !walletClient?.account || !publicClient) return null;
    const owner = walletClient;
    const reader = publicClient;
    const url = `https://api.pimlico.io/v2/${CHAIN_ID}/rpc?apikey=${encodeURIComponent(PIMLICO_API_KEY)}`;

    const client = (): Promise<SponsoredClient> => {
      const key = address.toLowerCase();
      let pending = clients.current.get(key);
      if (!pending) {
        const entryPoint = { address: entryPoint08Address, version: "0.8" } as const;
        const pimlico = createPimlicoClient({ chain: bscTestnet, transport: http(url), entryPoint });
        pending = (async () => {
          // The smart account is the wallet itself, upgraded in place through EIP-7702: the address,
          // the signatures and every encrypted permission stay the same as the wallet's.
          const account = await to7702SimpleSmartAccount({ client: reader as PublicClient, owner, entryPoint });
          return createSmartAccountClient({
            client: reader,
            chain: bscTestnet,
            account,
            paymaster: pimlico,
            bundlerTransport: http(url),
            userOperation: { estimateFeesPerGas: async () => (await pimlico.getUserOperationGasPrice()).fast },
          }) as unknown as SponsoredClient;
        })();
        pending.catch(() => clients.current.delete(key));
        clients.current.set(key, pending);
      }
      return pending;
    };

    return {
      send: async (call, callGasLimit) => {
        // Everything up to a prepared user operation is "not submitted": if the
        // paymaster or bundler refuses there, paying the fee directly is safe.
        let prepared: unknown;
        let smart: SponsoredClient;
        try {
          smart = await client();
          const code = await reader.getCode({ address });
          const delegatedTo = delegationTarget(code);
          if (delegatedTo && delegatedTo !== SIMPLE_7702_ACCOUNT.toLowerCase())
            throw new Error("This wallet is delegated to a different smart account, so Veyro cannot sponsor its fees. Pay the fee directly, or revoke that delegation in your wallet first.");
          // The authorization is only needed on the first sponsored transaction.
          let authorization: SignedAuthorization | undefined;
          if (!delegatedTo) {
            const nonce = await reader.getTransactionCount({ address, blockTag: "pending" });
            const signed = await signAuthorization({ contractAddress: SIMPLE_7702_ACCOUNT, chainId: CHAIN_ID, nonce }, { address });
            authorization = { address: signed.address, chainId: signed.chainId, nonce: signed.nonce, r: signed.r, s: signed.s, yParity: signed.yParity };
          }
          const data = encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args } as unknown as Parameters<typeof encodeFunctionData>[0]);
          prepared = await smart.prepareUserOperation({
            calls: [{ to: call.address, data, value: 0n }],
            callGasLimit,
            authorization,
            paymasterContext: { sponsorshipPolicyId: PIMLICO_POLICY_ID },
          });
        } catch (error) {
          if (error instanceof SponsoredSendError) throw error;
          throw new SponsoredSendError("not-submitted", error instanceof Error ? error.message : "Veyro could not cover the network fee this time.", error);
        }
        // From here the operation may reach the bundler even if the reply is lost,
        // so a failure is ambiguous and must never be resent automatically.
        let userOpHash: Hex;
        try {
          userOpHash = await smart.sendUserOperation(prepared);
        } catch (error) {
          throw new SponsoredSendError("ambiguous", "The fee sponsor did not confirm whether this was sent, so Veyro did not send it again. Check your recent activity before retrying.", error);
        }
        let userOpReceipt: { success: boolean; receipt: { transactionHash: Hex } };
        try {
          userOpReceipt = await smart.waitForUserOperationReceipt({ hash: userOpHash });
        } catch (error) {
          throw new SponsoredSendError("ambiguous", "This was sent, but the network has not confirmed it yet. Check your recent activity before retrying.", error);
        }
        // The bundler transaction succeeds even when the call inside reverts, so the
        // user operation's own success flag is the only honest confirmation.
        if (!userOpReceipt.success) throw new SponsoredSendError("reverted", "The network rejected this transaction. Nothing changed.");
        return userOpReceipt.receipt.transactionHash;
      },
    };
  }, [active, address, walletClient, publicClient, signAuthorization]);

  return (
    <WalletActionsContext.Provider value={actions}>
      <GaslessContext.Provider value={gasless}>{children}</GaslessContext.Provider>
    </WalletActionsContext.Provider>
  );
}
