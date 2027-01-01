import { useCreateWallet, useLoginWithPasskey, usePrivy, useSign7702Authorization, useSignupWithPasskey, useWallets } from "@privy-io/react-auth";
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

/** A contract call as the pages write it: the same shape wagmi's writeContract takes. */
export type ContractCall = { address: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] };

/** The 7702 implementation permissionless uses for a Simple account (to7702SimpleSmartAccount). */
const SIMPLE_7702_ACCOUNT: Address = "0xe6Cae83BdE06E4c305530e199D7217f42808555B";

type SponsoredClient = {
  sendTransaction(args: {
    to: Address;
    data: Hex;
    value: bigint;
    callGasLimit?: bigint;
    authorization?: SignedAuthorization;
    paymasterContext?: { sponsorshipPolicyId?: string };
  }): Promise<Hex>;
};

type WalletActions = {
  /** Creates a new passkey and a new Privy account with its embedded wallet. */
  signup: () => void;
  /** Signs in with a passkey already on this device. */
  login: () => void;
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
  const { address } = useConnection();
  const { data: walletClient } = useWalletClient();
  const publicClient = usePublicClient({ chainId: CHAIN_ID });
  const { signAuthorization } = useSign7702Authorization();
  const clients = useRef(new Map<string, Promise<SponsoredClient>>());
  const [failure, setFailure] = useState<Error | null>(null);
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
  const hasEmbedded = !!user?.linkedAccounts.some((account) => account.type === "wallet" && (account as { walletClientType?: string }).walletClientType === "privy");
  useEffect(() => {
    if (!user || hasEmbedded || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    createWallet()
      .catch(() => {})
      .finally(() => {
        creatingRef.current = false;
        setCreating(false);
      });
  }, [user, hasEmbedded, createWallet]);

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
    logout: () => { void logout(); },
    busy: intent !== null || inFlight(signupState.status) || inFlight(loginState.status) || creating,
    error: failure ?? passkeyError,
  }), [intent, logout, signupState.status, loginState.status, creating, failure, passkeyError]);

  const embedded = wallets.find((wallet) => wallet.walletClientType === "privy");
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
        const smart = await client();
        const code = await reader.getCode({ address });
        // Once upgraded, the wallet's code starts with the 7702 prefix and points at the account.
        // The authorization is only needed on the first sponsored transaction.
        let authorization: SignedAuthorization | undefined;
        if (!code || !code.toLowerCase().startsWith("0xef0100")) {
          const nonce = await reader.getTransactionCount({ address, blockTag: "pending" });
          const signed = await signAuthorization({ contractAddress: SIMPLE_7702_ACCOUNT, chainId: CHAIN_ID, nonce }, { address });
          authorization = { address: signed.address, chainId: signed.chainId, nonce: signed.nonce, r: signed.r, s: signed.s, yParity: signed.yParity };
        }
        const data = encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args } as unknown as Parameters<typeof encodeFunctionData>[0]);
        return smart.sendTransaction({
          to: call.address,
          data,
          value: 0n,
          callGasLimit,
          authorization,
          ...(PIMLICO_POLICY_ID && { paymasterContext: { sponsorshipPolicyId: PIMLICO_POLICY_ID } }),
        });
      },
    };
  }, [active, address, walletClient, publicClient, signAuthorization]);

  return (
    <WalletActionsContext.Provider value={actions}>
      <GaslessContext.Provider value={gasless}>{children}</GaslessContext.Provider>
    </WalletActionsContext.Provider>
  );
}
