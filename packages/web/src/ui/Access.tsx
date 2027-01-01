import { Globe, KeyRound, LockOpen } from "lucide-react";
import type { ReactNode } from "react";
import { useConnection } from "wagmi";
import { PRIVY_LOGIN } from "../lib/privy";
import type { useAmounts } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain } from "../lib/tx";
import { Button, Countdown, Problem, Title } from "./index";
import { useConnectWallet } from "./Shell";

export const linkLook = "font-medium text-brand underline-offset-4 hover:underline";

/** The heading of a page that shows amounts, with the button that opens them. `action` is the page's main button. */
export function LockHead({ title, action, canUnlock = true, onUnlock }: { title: string; action?: ReactNode; canUnlock?: boolean; onUnlock?: () => void }) {
  const session = useSession();
  return (
    <>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <Title>{title}</Title>
        <div className="head-actions">
          {canUnlock && (session.unlocked ? <p className="flex h-11 items-center gap-3 text-sm text-muted"><span>Locks in <Countdown endsAt={session.endsAt} /></span><button type="button" className={`h-11 ${linkLook}`} onClick={session.lock}>Lock now</button></p>
            : <Button kind="quiet" onClick={() => (onUnlock ? onUnlock() : void session.unlock())} disabled={session.isUnlocking}>{session.isUnlocking ? "Sign in your wallet" : <><LockOpen aria-hidden="true" />Unlock amounts</>}</Button>)}
          {action}
        </div>
      </div>
      {session.error && <div className="mt-3"><Problem>{explain(session.error)}</Problem></div>}
    </>
  );
}

export type View = "public" | "private";

/** Turns a page between what anyone sees and what this wallet sees. */
export function ViewSwitch({ view, setView, name }: { view: View; setView: (view: View) => void; name: string }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-xl bg-well p-1" role="group" aria-label="Who is looking">
      {(["public", "private"] as const).map((one) => (
        <button key={one} type="button" aria-pressed={view === one} onClick={() => setView(one)} className={`flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${view === one ? "bg-white text-ink shadow-[0_1px_3px_rgb(23_19_15/0.14)]" : "text-muted hover:text-ink"}`}>
          {one === "public" ? <Globe className="size-4.5" aria-hidden="true" /> : <KeyRound className="size-4.5" aria-hidden="true" />}
          {one === "public" ? "Public view" : name}
        </button>
      ))}
    </div>
  );
}

type Access = {
  view: View;
  /** Still finding out what this wallet can read. */
  checking: boolean;
  amounts: Pick<ReturnType<typeof useAmounts>, "readable" | "clear">;
  /** Who can read these amounts, for someone who cannot. */
  denied: string;
  connect: string;
  /** The page's next step has its own unlock button, so show one. */
  stepUnlocks: boolean;
  /** The next step is the main button of the page. */
  quiet: boolean;
};

/** Under the card with the amounts: why they are locked, or how long they stay open. */
export function AccessNote({ view, checking, amounts: { readable, clear }, denied, connect, stepUnlocks, quiet }: Access) {
  const { address } = useConnection();
  const session = useSession();
  const wallet = useConnectWallet();
  if (view === "public") return <p>What anyone can see on the blockchain. Amounts stay encrypted.</p>;
  if (!address) return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-4">
        {wallet.hasWallet ? <><Button onClick={PRIVY_LOGIN ? wallet.signup : wallet.connect} disabled={wallet.isPending}>{PRIVY_LOGIN ? "Create a passkey wallet" : "Connect wallet"}</Button><p>{connect}</p></> : <p>Open this page in a browser with a crypto wallet to read amounts.</p>}
      </div>
      {PRIVY_LOGIN && (
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <button type="button" className={`h-11 ${linkLook}`} onClick={wallet.signin} disabled={wallet.isPending}>Sign in with a passkey</button>
          <button type="button" className={`h-11 ${linkLook}`} onClick={wallet.external} disabled={wallet.isPending}>Use my existing browser wallet</button>
        </div>
      )}
      {wallet.error && <Problem>{explain(wallet.error)}</Problem>}
    </div>
  );
  if (checking) return <p role="status">Checking what this wallet can read</p>;
  if (readable.error) return <Problem>Could not check access. {explain(readable.error)}</Problem>;
  if (readable.handles.length === 0) return <p>This wallet has no access to these amounts. {denied}</p>;
  if (!session.unlocked) return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-4">{!stepUnlocks && <Button kind={quiet ? "quiet" : "primary"} onClick={session.unlock} disabled={session.isUnlocking}>{session.isUnlocking ? "Sign in your wallet" : <><LockOpen aria-hidden="true" />Unlock amounts</>}</Button>}<p>Unlocking takes one free signature. Amounts lock again after 15 minutes.</p></div>
      {session.error && !stepUnlocks && <Problem>{explain(session.error)}</Problem>}
    </div>
  );
  if (clear.error) return <div className="flex flex-wrap items-center gap-4"><Problem>Could not decrypt. {explain(clear.error)}</Problem><Button kind="quiet" onClick={() => clear.refetch()}>Try again</Button></div>;
  if (clear.isPending) return <p role="status">Decrypting on this device</p>;
  return <p>Amounts lock again in <Countdown endsAt={session.endsAt} />. <button type="button" className={`relative after:absolute after:-inset-3 ${linkLook}`} onClick={session.lock}>Lock now</button></p>;
}
