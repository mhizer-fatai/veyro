import { useEffect } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router";
import { useConnect, useConnection, useConnectors } from "wagmi";
import { useAccount, type Side } from "../lib/account";
import { useCanPay } from "../lib/runs";
import { explain } from "../lib/tx";
import { Button, buttonLook, Page, Problem } from "./index";
import { SideNav } from "./SideNav";

export function useConnectWallet() {
  const connect = useConnect();
  const [connector] = useConnectors();
  const hasWallet = typeof window !== "undefined" && "ethereum" in window;
  return { connect: () => connector && connect.mutate({ connector }), hasWallet, isPending: connect.isPending, error: connect.error };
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

/** Pages that move the business's money. The contracts let one wallet do that. */
export function Pays({ pot }: { pot?: "payroll" | "bills" }) {
  const { address } = useConnection();
  const pays = useCanPay(address);
  if (pays.error) return <Page head={null}><Problem>Could not read the network. {explain(pays.error)}</Problem><Button kind="quiet" className="mt-4" onClick={pays.refetch}>Try again</Button></Page>;
  if (pays.isLoading) return <Page head={null}><p role="status" className="text-muted">Checking this wallet</p></Page>;
  return (pot ? pays[pot] : pays.payroll || pays.bills) ? <Outlet /> : <Navigate to="/app" replace />;
}
