import { useEffect, type ReactNode } from "react";
import { Banknote, CircleUserRound, Plus, ReceiptText, ShieldCheck, Wallet as WalletIcon } from "lucide-react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { useConnect, useConnectors } from "wagmi";
import { explain } from "../lib/tx";
import { Blank, Button, Problem } from "./index";
import { useGo } from "./motion";
import { SideNav } from "./SideNav";

export function useConnectWallet() {
  const connect = useConnect();
  const [connector] = useConnectors();
  const hasWallet = typeof window !== "undefined" && "ethereum" in window;
  return { connect: () => connector && connect.mutate({ connector }), hasWallet, isPending: connect.isPending, error: connect.error };
}

export function ConnectPrompt({ children }: { children: ReactNode }) {
  const wallet = useConnectWallet();
  return (
    <Blank action={wallet.hasWallet && <Button onClick={wallet.connect} disabled={wallet.isPending}><WalletIcon aria-hidden="true" />{wallet.isPending ? "Check your wallet" : "Connect wallet"}</Button>}>
      <p className="max-w-sm font-display text-xl leading-snug font-semibold tracking-tight lg:max-w-md lg:text-3xl lg:leading-tight">{wallet.hasWallet ? children : "Open this page in a browser with a crypto wallet."}</p>
      {wallet.error && <div className="mt-3"><Problem>{explain(wallet.error)}</Problem></div>}
    </Blank>
  );
}

const tabs = [
  { to: "/app", name: "Payroll", icon: Banknote },
  { to: "/app/new", name: "New", icon: Plus },
  { to: "/app/payslips", name: "Payslips", icon: ReceiptText },
  { to: "/app/auditors", name: "Auditors", icon: ShieldCheck },
  { to: "/app/account", name: "Account", icon: CircleUserRound },
];

/** Which tab a screen belongs to, and how to move to another tab from there. */
function useTabs() {
  const { pathname } = useLocation();
  const { link } = useGo();
  const active = Math.max(0, tabs.findIndex((tab) => tab.to === (pathname === "/app/funds" ? "/app/account" : pathname))); // a run belongs to Payroll
  const open = (i: number) => (pathname === tabs[i]!.to ? undefined : link(tabs[i]!.to, i === active ? "match" : i > active ? "next" : "back"));
  return { active, open };
}

function Dock() {
  const { active, open } = useTabs();
  return (
    <nav className="dock" aria-label="Main">
      <ul>
        <li className="dock-lens" style={{ transform: `translateX(${active * 100}%)` }} aria-hidden="true" />
        {tabs.map((tab, i) => (
          <li key={tab.to} className="relative">
            <NavLink to={tab.to} end onClick={open(i)} className={`grid h-14 place-content-center justify-items-center gap-1 rounded-3xl text-xs font-medium transition-[scale] duration-150 select-none active:scale-95 ${i === active ? "text-white" : ""}`}>
              <tab.icon className="size-5.5" strokeWidth={1.75} aria-hidden="true" />
              {tab.name}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Shell() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0); // keep the braces: newer browsers return a promise here, which React would call as cleanup
  }, [pathname]);
  return (
    <div className="shell">
      <SideNav />
      <div className="page mx-auto min-h-dvh max-w-6xl">
        <Link to="/" aria-label="Veyro website" className="home"><img src="/logo.svg" alt="Veyro" className="logo h-7 sm:h-8" /></Link>
        <Outlet />
      </div>
      <div className="status-bar" aria-hidden="true" />
      <div className="home-bar" aria-hidden="true" />
      <Dock />
    </div>
  );
}
