import { getAddress, type Hex } from "viem";
import { formatAmount, RUN, shorten, type Approval, type RunState, type Tone } from "./payroll";

/** One thing that waits for the person looking, and the page where they do it. */
export type Task = { key: string; title: string; note: string; to: string; /** The same step in a word or two, for a button in a table. */ verb?: string };

type Viewer = {
  isOwner: boolean;
  /** Their role in the company's records. Without a server there are none. */
  role?: "OWNER" | "APPROVER" | "OPS_ADMIN";
  isMine: boolean;
  /** "off" when no server keeps approvals, so the chain alone decides. */
  approval: Approval | "off";
  /** How much payroll lacks for this run, once amounts are unlocked. */
  short?: bigint;
};

/** What a payroll needs from this person now, in the same order as the payroll's own page. Null when it waits for somebody else. */
export function runTask(run: { id: Hex; label: string; people: number }, state: RunState, { isOwner, role, isMine, approval, short }: Viewer): Task | null {
  if (state.status !== RUN.CREATED && state.status !== RUN.CERTIFIED) return null;
  const task = (verb: string, title: string, note: string, to = `/app/run/${run.id}`): Task => ({ key: run.id, title, note, to, verb });
  const people = `${run.people} ${run.people === 1 ? "person" : "people"}`;

  if (state.budgetCertified && !state.budgetPassed) return isOwner ? task("Cancel", `Cancel ${run.label}`, "It is over the budget cap") : null;
  if (approval === "none" || approval === "draft") return isOwner || isMine || role === "OWNER" ? task("Ask approval", `Ask for approval of ${run.label}`, "Nobody has approved it yet") : null;
  if (approval === "waiting") return !isMine && (role === "OWNER" || role === "APPROVER") ? task("Approve", `Approve ${run.label}`, `${people} to pay`) : null;
  if (!isOwner) return null;
  if (state.status === RUN.CERTIFIED) return short ? task("Add funds", `Add funds for ${run.label}`, `Short by ${formatAmount(short)} cUSDC`, "/app/funds") : task("Pay", `Pay ${run.label}`, people);
  return state.budgetCheckRequested ? task("Finish check", `Finish the budget check for ${run.label}`, "The answer still has to go on chain") : task("Check budget", `Check the budget for ${run.label}`, "Approved, and ready for the check");
}

/** Something that happened. A % in the text stands for the invoice, whose number only the company knows. `who` is the wallet that did it, when the source can prove it. */
export type News = { key: string; at: number; who?: string; text: string; adds?: number; tone?: Tone; invoice?: Hex };

export type LogEntry = { id: string; actorWallet: string | null; action: string; entityId: string | null; metadata: Record<string, unknown>; createdAt: string };

/**
 * What only the server knows: approvals, people and the team.
 * The steps on the chain are left out on purpose. The server names whoever reported them, not whoever made them.
 */
export function logNews(entries: LogEntry[], nameOf: (recordId: string) => string | undefined, personName: (wallet: string) => string | undefined): News[] {
  return entries.flatMap((entry): News[] => {
    const news = (text: string, more: Partial<News> = {}): News[] => [{ key: `log-${entry.id}`, at: Date.parse(entry.createdAt), who: entry.actorWallet ?? undefined, text, ...more }];
    const item = entry.entityId ? nameOf(entry.entityId) : undefined;
    const wallet = typeof entry.metadata.walletAddress === "string" ? entry.metadata.walletAddress : undefined;
    if (item && (entry.action === "PAYROLL_RUN_SUBMITTED" || entry.action === "INVOICE_SUBMITTED")) return news(`asked for approval of ${item}`, { tone: "orange" });
    if (item && entry.action === "APPROVAL_APPROVED") return news(`approved ${item}`, { tone: "blue" });
    if (item && entry.action === "APPROVAL_REJECTED") return news(`sent back ${item}`, { tone: "red" });
    if (wallet && entry.action === "VENDOR_CREATED") return news(`added vendor ${personName(wallet) ?? shorten(getAddress(wallet))}`);
    if (wallet && entry.action === "EMPLOYEE_CREATED") return news(`added ${personName(wallet) ?? shorten(getAddress(wallet))}`, { adds: 1 });
    if (wallet && entry.action === "MEMBER_ADDED") return news(`added ${shorten(getAddress(wallet))} to the team`);
    return [];
  });
}

/** Newest first. People added one after the other become one line. */
export function joinNews(...lists: News[][]): News[] {
  const joined: News[] = [];
  for (const item of lists.flat().sort((a, b) => b.at - a.at)) {
    const last = joined[joined.length - 1];
    if (last?.adds && item.adds && last.who === item.who) {
      const adds = last.adds + item.adds;
      joined[joined.length - 1] = { ...last, adds, text: `added ${adds} people` };
    } else joined.push(item);
  }
  return joined;
}

/** A payment that went out: when, to whom, and its two parts. An undefined amount is locked. */
export type Payment = { at: number; to: "people" | "vendors"; net?: bigint; tax?: bigint };
export type Month = { key: string; people?: bigint; vendors?: bigint; tax?: bigint };

/** Payments added up by calendar month, newest first. One locked amount locks its whole column for that month. */
export function byMonth(payments: Payment[]): Month[] {
  const months = new Map<string, Month>();
  const add = (a?: bigint, b?: bigint) => (a === undefined || b === undefined ? undefined : a + b);
  for (const { at, to, net, tax } of [...payments].sort((a, b) => b.at - a.at)) {
    const day = new Date(at), key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}`;
    const month = months.get(key) ?? { key, people: 0n, vendors: 0n, tax: 0n };
    months.set(key, { ...month, [to]: add(month[to], net), tax: add(month.tax, tax) });
  }
  return [...months.values()];
}
