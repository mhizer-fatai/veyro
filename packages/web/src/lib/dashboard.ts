import type { Hex } from "viem";
import { formatAmount, RUN, type Review, type RunState } from "./payroll";

/** One thing that waits for the owner, and the page where they do it. */
export type Task = { key: string; title: string; note: string; to: string; /** The same step in a word or two, for a button in a table. */ verb?: string };

/** What a payroll needs from the owner now, in the same order as the payroll's own page. `short` is how much payroll lacks for it, once amounts are unlocked. */
export function runTask(run: { id: Hex; label: string; people: number }, state: RunState, review: Review, short?: bigint): Task | null {
  if (state.status !== RUN.CREATED && state.status !== RUN.CERTIFIED) return null;
  const task = (verb: string, title: string, note: string, to = `/app/run/${run.id}?view=private`): Task => ({ key: run.id, title, note, to, verb });
  const people = `${run.people} ${run.people === 1 ? "person" : "people"}`;

  if (state.budgetCertified && !state.budgetPassed) return task("Cancel", `Cancel ${run.label}`, "It is over the budget cap");
  if (review !== "confirmed") return task("Review", `Review ${run.label}`, `${people} to pay`);
  if (state.status === RUN.CERTIFIED) return short ? task("Add funds", `Add funds for ${run.label}`, `Short by ${formatAmount(short)} cUSDC`, "/app/funds") : task("Pay", `Pay ${run.label}`, people);
  return state.budgetCheckRequested ? task("Finish check", `Finish the budget check for ${run.label}`, "The answer still has to go on chain") : task("Check budget", `Check the budget for ${run.label}`, "Confirmed, and ready for the check");
}

/** A payment that went out: when, to whom, and its two parts. An undefined amount is locked. */
export type Payment = { at: number; to: "people" | "suppliers"; net?: bigint; tax?: bigint };
export type Month = { key: string; people?: bigint; suppliers?: bigint; tax?: bigint };

/** Payments added up by calendar month, newest first. One locked amount locks its whole column for that month. */
export function byMonth(payments: Payment[]): Month[] {
  const months = new Map<string, Month>();
  const add = (a?: bigint, b?: bigint) => (a === undefined || b === undefined ? undefined : a + b);
  for (const { at, to, net, tax } of [...payments].sort((a, b) => b.at - a.at)) {
    const day = new Date(at), key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}`;
    const month = months.get(key) ?? { key, people: 0n, suppliers: 0n, tax: 0n };
    months.set(key, { ...month, [to]: add(month[to], net), tax: add(month.tax, tax) });
  }
  return [...months.values()];
}

/** Each account keeps its color on every screen. */
export const inks = { payroll: "var(--color-brand)", bills: "var(--color-blue)" };

/** What the money in an account is already meant for: the part of it that is owed, what stays, and what is missing. Undefined while either is locked. */
export function against(left?: bigint, owed?: bigint) {
  if (left === undefined || owed === undefined) return { covered: undefined, free: undefined, short: undefined };
  return owed > left ? { covered: left, free: 0n, short: owed - left } : { covered: owed, free: left - owed, short: 0n };
}

/**
 * Free money after paid obligations. A paid obligation consumes its gross:
 * net leaves the vault and withheld tax stays reserved inside it, so neither
 * part is available for the next payroll or bill.
 */
export function freeAfterPaidObligations(added?: bigint, paidGross?: bigint): bigint | undefined {
  if (added === undefined || paidGross === undefined) return undefined;
  return added > paidGross ? added - paidGross : 0n;
}

/** Shortfall for a gross obligation against free money. */
export function obligationShortfall(left?: bigint, grossNeed?: bigint): bigint | undefined {
  if (left === undefined || grossNeed === undefined) return undefined;
  return grossNeed > left ? grossNeed - left : 0n;
}
