import { useEffect, type ReactNode } from "react";
import { Wallet as WalletIcon } from "lucide-react";
import { Outlet, useLocation } from "react-router";
import { useConnect, useConnectors } from "wagmi";
import { explain } from "../lib/tx";
import { Blank, Button, Problem } from "./index";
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

export function Shell() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0); // keep the braces: newer browsers return a promise here, which React would call as cleanup
  }, [pathname]);
  return (
    <div className="shell">
      <SideNav />
      <div className="page mx-auto w-full max-w-6xl">
        <Outlet />
      </div>
    </div>
  );
}
