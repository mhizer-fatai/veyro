import { ArrowUpRight, CircleAlert, KeyRound, Plus, UserCheck, UserPlus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { hasServer } from "../lib/api";
import { useCompany, useSignIn } from "../lib/company";
import { txUrl } from "../lib/links";
import type { Approval } from "../lib/payroll";
import type { Pot, RunTxs } from "../lib/runs";
import { linkLook } from "./Access";
import { Button, buttonLook, Problem, Step as Tick } from "./index";
import { calm, useGo } from "./motion";

export type Step = { lead?: string; title?: string; icon?: ReactNode; note: string; go?: () => unknown; wait?: boolean; other?: { title: string; go: () => unknown }; link?: { to: string; title: string; icon?: ReactNode } };
export const addFunds = (pot: Pot) => ({ to: `/app/funds${pot === "invoices" ? "?for=invoices" : ""}`, title: "Add funds", icon: <Plus aria-hidden="true" /> });

type Change = { isPending: boolean; error: Error | null };
type Ask = {
  /** What gets approved. */
  thing: "payroll" | "invoice";
  isOwner: boolean;
  book: { approval: Approval; isMine: boolean; isLoading: boolean; error: Error | null; refetch: () => void };
  /** For something the chain has and the company's records do not. */
  add: Change & { step: Step };
  ask: Change & { go: () => void };
  decide: Change & { go: (decision: "APPROVE" | "REJECT") => void };
  /** What to look at before saying yes. */
  check: string;
};

/**
 * What has to happen in the company before the chain does anything: a second person approves.
 * The contracts do not know about this step, so the app asks for it before every step that leads to a payment.
 */
export function useApproval({ thing, isOwner, book, add, ask, decide, check }: Ask): { step: Step | null; problem: Error | null } {
  const { login, signIn, isPending: signingIn, error: signInError } = useSignIn();
  const mine = useCompany();
  const { company } = mine;
  const { approval, isMine } = book;
  const saving = add.isPending || ask.isPending || decide.isPending;
  const icon = <UserCheck aria-hidden="true" />;

  const step = (): Step | null => {
    if (!hasServer) return null;
    if (!login) return { title: signingIn ? "Sign in your wallet" : "Sign in to continue", note: `A second person approves each ${thing} before it is paid. Sign in with one free signature to see where this one stands.`, icon: <KeyRound aria-hidden="true" />, go: signIn, wait: signingIn };
    if (mine.error) return { title: "Try again", note: "Could not open your company.", go: () => mine.refetch() };
    if (mine.isLoading || book.isLoading) return { title: "Checking approval", note: "Reading your company's records.", wait: true };
    if (!company) return { note: `Name your company and add a second person, so they can approve this ${thing}.`, link: { to: "/app/people", title: "Set up company" } };
    if (book.error) return { title: "Try again", note: `Your company's records are not up to date with this ${thing}.`, go: book.refetch };
    if (approval === "none") return company.role === "APPROVER" ? { note: `This ${thing} is not in your company's records yet. The owner or the person who made it can add it.` } : { ...add.step, wait: saving };
    if (approval === "draft") return isMine || company.role === "OWNER" ? { title: saving ? "Saving" : "Ask for approval", icon, note: `This ${thing} has no approval yet. If it was sent back, cancel it and create a new one with the right figures.`, go: ask.go, wait: saving }
      : { note: `This ${thing} was sent back to the person who made it.` };
    if (approval === "waiting") {
      if (isMine || company.role === "OPS_ADMIN") return { lead: "Waiting for approval", note: isMine ? `You made this ${thing}, so someone else on your team approves it. This page updates when they do.` : "The owner or an approver has to answer.", link: isMine && isOwner ? { to: "/app/team", title: "Open team", icon: <UserPlus aria-hidden="true" /> } : undefined };
      return { lead: "Needs your approval", title: saving ? "Saving" : `Approve ${thing}`, icon, note: isOwner ? "Unlock the amounts and check them first." : check, go: () => decide.go("APPROVE"), wait: saving, other: { title: "Send back", go: () => decide.go("REJECT") } };
    }
    return isOwner ? null : { note: thing === "payroll" ? "Approved. The owner checks the budget and pays." : "Approved. The owner pays it." };
  };
  return { step: step(), problem: signInError ?? mine.error ?? book.error ?? add.error ?? ask.error ?? decide.error };
}

/** The next step of a payroll or an invoice: one button at a time, in reach of a thumb. */
export function NextStep({ next, step, busy, problem }: { next: Step; step: string | null; busy: boolean; problem: string | null }) {
  const { link } = useGo();
  const go = next.link && link(next.link.to, "match");
  return (
    <section className="mt-3 border-t border-line pt-4" aria-label="Next step">
      {next.lead && <p className="mb-1 flex items-center gap-2 font-medium"><CircleAlert className="size-5 text-brand" aria-hidden="true" />{next.lead}</p>}
      <p className="text-sm text-muted">{next.note} {next.link && next.title && <Link to={next.link.to} onClick={go} className={linkLook}>{next.link.title}</Link>}</p>
      {problem && <div className="mt-3"><Problem>{problem}</Problem></div>}
      {(next.title || next.link) && (
        <div className="next-step mt-4 flex gap-2">
          {next.title ? <Button className="h-12 min-w-0 flex-1" onClick={next.go} disabled={busy || next.wait}>{!busy && !next.wait && next.icon}{step ?? next.title}</Button>
            : next.link && <Link to={next.link.to} onClick={go} className={`${buttonLook()} h-12 flex-1`}>{next.link.icon}{next.link.title}</Link>}
          {next.other && <Button kind="quiet" className="h-12" onClick={next.other.go} disabled={busy || next.wait}>{next.other.title}</Button>}
        </div>
      )}
    </section>
  );
}

/** How far a payroll or an invoice has got. */
export function Steps({ steps }: { steps: { name: string; done: boolean }[] }) {
  return (
    <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {steps.map((s) => <li key={s.name} className={`flex items-center gap-1.5 font-medium whitespace-nowrap ${s.done ? "" : "text-muted"}`}><Tick done={s.done} />{s.name}{!s.done && <span className="sr-only">, not done</span>}</li>)}
    </ol>
  );
}

/** The transactions behind the steps, so anyone can check them without this app. */
export function Proof({ txs }: { txs: RunTxs }) {
  const names: Record<keyof RunTxs, string> = { created: "Created", checked: "Budget check", certified: "Budget answer", paid: "Payment", cancelled: "Cancelled" };
  const done = (Object.keys(names) as (keyof RunTxs)[]).flatMap((key) => (txs[key] ? [{ name: names[key], hash: txs[key] }] : []));
  if (done.length === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-4 text-sm text-muted">
      On BscScan
      {done.map(({ name, hash }) => <a key={name} href={txUrl(hash)} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center gap-0.5 font-medium text-ink underline decoration-field underline-offset-4 hover:decoration-ink">{name}<ArrowUpRight className="size-4 text-muted" aria-hidden="true" /></a>)}
    </p>
  );
}

/** True for a moment after a payment goes through on this page. What was already paid stays quiet. */
export function useJustPaid(status: number | undefined, ready: number, paidStatus: number) {
  const [before, setBefore] = useState(status);
  const [paid, setPaid] = useState(false);
  if (status !== before) { // in one step with the new state, so the news starts before the next picture shows
    setBefore(status);
    if (before === ready && status === paidStatus) setPaid(true);
  }
  useEffect(() => {
    if (!paid) return;
    document.querySelector(".hero")?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
    const timer = setTimeout(() => setPaid(false), 2450); // as long as the news on the card in index.css
    return () => clearTimeout(timer);
  }, [paid]);
  return paid;
}
