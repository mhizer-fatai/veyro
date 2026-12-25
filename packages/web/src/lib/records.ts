import type { Hex } from "viem";
import { RUN, type Approval, type RunState } from "./payroll";
import type { RunTxs } from "./runs";

export type RecordStatus = "DRAFT" | "AWAITING_APPROVAL" | "PENDING_BUDGET_CHECK" | "CERTIFIED" | "EXECUTED" | "CANCELLED";

/** A payroll in the company's records. The money itself is only ever on the chain. */
export type RunRecord = {
  id: string;
  onchainRunId: Hex;
  status: RecordStatus;
  createdBy: string | null;
  budgetPassed: boolean | null;
  txHashBudgetRequested: string | null;
};

export const approvalOf = (record?: RunRecord): Approval => (!record ? "none" : record.status === "DRAFT" ? "draft" : record.status === "AWAITING_APPROVAL" ? "waiting" : "approved");

type Post = { path: "budget-check" | "certify" | "execute" | "cancel"; body: { txHash: Hex; passed?: boolean } };

/**
 * What the chain knows and the records do not yet, in the order the server takes it.
 * The records follow the chain this way after every step, and also after a closed tab or a lost connection.
 * Returns null while a transaction it needs is not readable yet.
 */
export function missingPosts(run: RunState, record: RunRecord, txs: RunTxs): Post[] | null {
  const posts: Post[] = [];
  const needs: (Hex | undefined)[] = [];
  const add = (path: Post["path"], txHash: Hex | undefined, passed?: boolean) => {
    needs.push(txHash);
    if (txHash) posts.push({ path, body: passed === undefined ? { txHash } : { txHash, passed } });
  };
  const { status } = record;
  if (run.status === RUN.CANCELLED) {
    if (status !== "CANCELLED" && status !== "EXECUTED") add("cancel", txs.cancelled);
  } else if (status === "PENDING_BUDGET_CHECK" || status === "CERTIFIED") {
    if (run.budgetCheckRequested && !record.txHashBudgetRequested) add("budget-check", txs.checked);
    if (run.budgetCertified && record.budgetPassed === null) add("certify", txs.certified, run.budgetPassed);
    if (run.status === RUN.EXECUTED) add("execute", txs.paid);
  }
  return needs.every(Boolean) ? posts : null;
}
