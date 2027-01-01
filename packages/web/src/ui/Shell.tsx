import { useEffect } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router";
import { useConnect, useConnection, useConnectors } from "wagmi";
import { useAccount, type Side } from "../lib/account";
import { useWalletActions } from "../lib/gasless";
import { explain } from "../lib/tx";
import { useVaults } from "../lib/vaults";
import { Button, buttonLook, Problem } from "./index";
import { SideNav } from "./SideNav";

export function useConnectWallet() {
  const connect = useConnect();
  const [connector] = useConnectors();
  const actions = useWalletActions();
  // With Privy: `signup` creates a new passkey wallet, `signin` signs in with a passkey
  // already on this device, and `external` connects an existing browser wallet as a
  // secondary path (existing owners, or when passkeys are unavailable). `connect` is the
  // existing-holder path for pages that only need a wallet to unlock amounts.
  // Without Privy, every one of them connects the browser wallet as before.
  const hasExternal = typeof window !== "undefined" && "ethereum" in window;
  if (actions) {
    return { hasWallet: true, hasExternal, kind: actions.kind, isPending: actions.busy, error: actions.error, signup: actions.signup, signin: actions.login, external: actions.external, connect: actions.login };
  }
  const injected = () => { if (connector) connect.mutate({ connector }); };
  return { hasWallet: hasExternal, hasExternal, kind: hasExternal ? ("external" as const) : undefined, isPending: connect.isPending, error: connect.error, signup: injected, signin: injected, external: injected, connect: injected };
}

const isRecord = (path: string) => /^\/app\/(run|bills)\/0x/i.test(path);

/** The app around a page. Someone without an account is sent to the start, except on a payroll or a bill: the chain shows those to anyone. */
export function Shell() {
  const { pathname } = useLocation();
  const { status } = useConnection();
  const { side, isLoading, error, refetch } = useAccount();
  useEffect(() => {
    window.scrollTo(0, 0); // keep the braces: newer browsers return a promise here, which React would call as cleanup
  }, [pathname]);
  if (side) return <div className="shell"><SideNav side={side} /><div className="page mx-auto w-full max-w-6xl"><Outlet /></div></div>;
  if (isRecord(pathname)) return <div className="shell shell-open"><Visitor /><div className="page mx-auto w-full max-w-6xl"><Outlet /></div></div>;
  if (error) return <div className="shell shell-open"><Visitor /><div className="page mx-auto w-full max-w-6xl pt-8"><Problem>{explain(error)}</Problem><Button kind="quiet" className="mt-4" onClick={refetch}>Try again</Button></div></div>;
  if (isLoading || status === "reconnecting" || status === "connecting") return <div className="shell shell-open"><Visitor /><p role="status" className="page mx-auto w-full max-w-6xl pt-8 text-muted">Opening your account</p></div>;
  return <Navigate to="/app/start" replace />;
}

const Visitor = () => <header className="bar"><Link to="/" aria-label="Veyro website" className="py-2 pr-4"><img src="/logo.svg" alt="Veyro" className="h-7" /></Link><Link to="/app/start" className={buttonLook("quiet")}>Sign in</Link></header>;

/** Pages of one kind of account. */
export function Only({ side }: { side: Side }) {
  return useAccount().side === side ? <Outlet /> : <Navigate to="/app" replace />;
}

/** Pages that move the business's money. They need the business's own vaults, created from the dashboard. */
export function Pays({ pot }: { pot?: "payroll" | "bills" }) {
  const { payroll, bills } = useVaults();
  return (pot ? (pot === "payroll" ? payroll : bills) : payroll || bills) ? <Outlet /> : <Navigate to="/app" replace />;
}
