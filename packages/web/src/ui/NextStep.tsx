import { ArrowUpRight, CircleAlert, ClipboardCheck, KeyRound, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useCompany, useSignIn } from "../lib/account";
import { txUrl } from "../lib/links";
import type { Review } from "../lib/payroll";
import type { Pot, RunTxs } from "../lib/runs";
import { linkLook } from "./Access";
import { useAsk } from "./Ask";
import { Button, buttonLook, Problem, Step as Tick } from "./index";
import { calm, useGo } from "./motion";

export type Step = { lead?: string; title?: string; icon?: ReactNode; note: string; go?: () => unknown; wait?: boolean; link?: { to: string; title: string; icon?: ReactNode } };
export const addFunds = (pot: Pot) => ({ to: `/app/funds${pot === "bills" ? "?for=bills" : ""}`, title: "Add funds", icon: <Plus aria-hidden="true" /> });

type Change = { isPending: boolean; error: Error | null };
type Props = {
  thing: "payroll" | "bill";
  book: { review: Review; isLoading: boolean; error: Error | null; refetch: () => void };
  /** For something the chain has and the business's records do not. */
  add: Change & { step: Step };
  confirm: Change & { go: () => void };
  /** What the owner agrees to, in the question itself. */
  summary: ReactNode;
};

/**
 * The owner's last look before anything can be paid. The contracts do not know about it,
 * so the app asks for it before every step that leads to a payment.
 */
export function useReview({ thing, book, add, confirm, summary }: Props): { step: Step | null; problem: Error | null } {
  const { login, signIn, isPending: signingIn, error: signInError } = useSignIn();
  const mine = useCompany();
  const ask = useAsk();
  const step = (): Step | null => {
    if (!login) return { title: signingIn ? "Sign in your wallet" : "Sign in to continue", note: `Sign in with one free signature to see where this ${thing} stands.`, icon: <KeyRound aria-hidden="true" />, go: signIn, wait: signingIn };
    if (mine.error) return { title: "Try again", note: "Could not open your business.", go: () => mine.refetch() };
    if (mine.isLoading || book.isLoading) return { title: "Checking your records", note: `Looking for this ${thing} in your records.`, wait: true };
    if (!mine.company) return { note: `Create your business first, so this ${thing} has a place in its records.`, link: { to: "/app/start?as=business", title: "Create your business" } };
    if (book.error) return { title: "Try again", note: `Your records are not up to date with this ${thing}.`, go: book.refetch };
    if (book.review === "none") return { ...add.step, wait: add.isPending };
    if (book.review === "confirmed") return null;
    const review = async () => { if (await ask({ title: `Confirm this ${thing}?`, note: <>{summary}<p className="mt-3">{thing === "payroll" ? "This is your final check before the encrypted budget check and the payment." : "This is your final check before the payment. Your business partner then sees it under Get paid."}</p></>, yes: "Confirm", no: "Back" })) confirm.go(); };
    return { lead: "Awaiting your confirmation", title: confirm.isPending ? "Saving" : "Review and confirm", icon: <ClipboardCheck aria-hidden="true" />, note: "Unlock the amounts and check them first. If something is wrong, cancel it and create a new one.", go: review, wait: confirm.isPending };
  };
  return { step: step(), problem: signInError ?? mine.error ?? book.error ?? add.error ?? confirm.error };
}

/** The next step of a payroll or a bill: one button at a time, in reach of a thumb. */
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
        </div>
      )}
    </section>
  );
}

/** How far a payroll or a bill has got. */
export function Steps({ steps }: { steps: { name: string; done: boolean }[] }) {
  return (
    <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {steps.map((s) => <li key={s.name} className={`flex items-center gap-1.5 font-medium whitespace-nowrap ${s.done ? "" : "text-muted"}`}><Tick done={s.done} />{s.name}{!s.done && <span className="sr-only">, not done</span>}</li>)}
    </ol>
  );
}

/** The transactions behind the steps, so anyone can check them without this app. */
export function Proof({ txs }: { txs: RunTxs }) {
  const names: Record<keyof RunTxs, string> = { created: "Created", checked: "Budget check", certified: "Budget answer", solvent: "Funds proof", paid: "Payment", cancelled: "Cancelled" };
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
