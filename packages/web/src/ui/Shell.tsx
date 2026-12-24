import { useEffect, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { useConnect, useConnectors } from "wagmi";
import { explain } from "../lib/tx";
import { Button, Problem } from "./index";

export function useConnectWallet() {
  const connect = useConnect();
  const [connector] = useConnectors();
  const hasWallet = typeof window !== "undefined" && "ethereum" in window;
  return { connect: () => connector && connect.mutate({ connector }), hasWallet, isPending: connect.isPending, error: connect.error };
}

export function ConnectPrompt({ children }: { children: ReactNode }) {
  const wallet = useConnectWallet();
  return (
    <div className="grid justify-items-start gap-4">
      <p className="max-w-md text-muted">{wallet.hasWallet ? children : "Open this page in a browser with a crypto wallet."}</p>
      {wallet.hasWallet && <Button onClick={wallet.connect} disabled={wallet.isPending}>{wallet.isPending ? "Check your wallet" : "Connect wallet"}</Button>}
      {wallet.error && <Problem>{explain(wallet.error)}</Problem>}
    </div>
  );
}

const tabs = [
  { to: "/", name: "Payroll", icon: <path d="M4 6.5h16M4 12h16M4 17.5h10" /> },
  { to: "/new", name: "New", icon: <path d="M12 5v14M5 12h14" /> },
  { to: "/payslips", name: "Payslips", icon: <path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2zM9.5 8.5h5M9.5 12.5h5" /> },
  { to: "/auditors", name: "Auditors", icon: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></> },
  { to: "/account", name: "Account", icon: <><circle cx="12" cy="8.5" r="4" /><path d="M4.5 20c.9-3.6 3.8-5.5 7.5-5.5s6.6 1.9 7.5 5.5" /></> },
];

function Dock() {
  const { pathname } = useLocation();
  const active = Math.max(0, tabs.findIndex((tab) => tab.to === (pathname === "/funds" ? "/account" : pathname))); // a run belongs to Payroll
  return (
    <nav className="dock" aria-label="Main">
      <ul>
        <li className="dock-lens" style={{ transform: `translateX(${active * 100}%)` }} aria-hidden="true" />
        {tabs.map((tab, i) => (
          <li key={tab.to} className="relative">
            <NavLink to={tab.to} end className={`grid h-14 place-content-center justify-items-center gap-1 rounded-3xl text-xs font-medium transition-[scale] duration-150 select-none active:scale-95 ${i === active ? "text-white" : ""}`}>
              <svg viewBox="0 0 24 24" className="size-5.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{tab.icon}</svg>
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
    <>
      <div className="page mx-auto min-h-dvh max-w-6xl px-5 sm:px-8 pt-[env(safe-area-inset-top,0px)] pb-[calc(8rem+env(safe-area-inset-bottom,0px))]">
        <header className="flex h-16 items-center sm:h-24"><Link to="/" aria-label="Veyro home"><img src="/logo.svg" alt="Veyro" className="-ml-0.5 h-7 sm:h-8" /></Link></header>
        <Outlet />
      </div>
      <Dock />
    </>
  );
}
