import { Link, Outlet } from "react-router";
import { useConnect, useConnection, useConnectors, useDisconnect } from "wagmi";
import { shorten } from "../lib/payroll";
import { explain } from "../lib/tx";
import { Button, Problem } from "./index";

export function useConnectWallet() {
  const connect = useConnect();
  const [connector] = useConnectors();
  const hasWallet = typeof window !== "undefined" && "ethereum" in window;
  return { connect: () => connector && connect.mutate({ connector }), hasWallet, isPending: connect.isPending, error: connect.error };
}

export function Shell() {
  const { address } = useConnection();
  const { mutate: disconnect } = useDisconnect();
  const wallet = useConnectWallet();
  return (
    <div className="mx-auto min-h-dvh max-w-5xl px-5 pb-20 sm:px-8">
      <header className="flex h-20 items-center justify-between">
        <Link to="/" aria-label="Veyro home"><img src="/logo.svg" alt="Veyro" className="-ml-0.5 h-8" /></Link>
        {address ? (
          <div className="flex items-center gap-4 text-sm"><span className="num">{shorten(address)}</span><button type="button" className="py-3 text-muted hover:text-ink" onClick={() => disconnect()}>Disconnect</button></div>
        ) : wallet.hasWallet ? (
          <Button kind="quiet" onClick={wallet.connect} disabled={wallet.isPending}>{wallet.isPending ? "Check your wallet" : "Connect wallet"}</Button>
        ) : null}
      </header>
      {wallet.error && <div className="mb-6"><Problem>{explain(wallet.error)}</Problem></div>}
      <Outlet />
    </div>
  );
}
