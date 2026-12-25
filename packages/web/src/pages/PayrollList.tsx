import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { formatDate, periodLabel } from "../lib/format";
import { navigate, useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { PayrollRunStatus } from "../lib/types";
import { Icon } from "../components/Icon";
import { EncryptedDraftModal } from "../components/dialogs";
import {
  Button,
  EmptyState,
  EncryptedValue,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  StatusPill,
  Tabs,
} from "../components/ui";

type TabId = "ALL" | PayrollRunStatus;

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "DRAFT", label: "Draft" },
  { id: "AWAITING_APPROVAL", label: "Awaiting approval" },
  { id: "PENDING_BUDGET_CHECK", label: "Budget check" },
  { id: "CERTIFIED", label: "Certified" },
  { id: "EXECUTED", label: "Executed" },
  { id: "CANCELLED", label: "Cancelled" },
];

export function PayrollList() {
  useDocumentTitle("Payroll runs");
  const { currentOrg } = useSession();
  const orgId = currentOrg!.id;
  const role = currentOrg!.role;
  const canMake = role === "OWNER" || role === "OPS_ADMIN";
  const [tab, setTab] = useState<TabId>("ALL");
  const [draftModal, setDraftModal] = useState(false);

  const state = useLoad(() => api.payroll.list(orgId, { limit: 100 }), [orgId]);

  const items = useMemo(() => state.data?.items ?? [], [state.data]);
  const counts = useMemo(() => {
    const map: Record<TabId, number> = {
      ALL: items.length,
      DRAFT: 0,
      AWAITING_APPROVAL: 0,
      PENDING_BUDGET_CHECK: 0,
      CERTIFIED: 0,
      EXECUTED: 0,
      CANCELLED: 0,
    };
    for (const item of items) map[item.status] += 1;
    return map;
  }, [items]);
  const filtered = tab === "ALL" ? items : items.filter((run) => run.status === tab);

  return (
    <>
      <PageHeader
        eyebrow="Payroll"
        title="Payroll runs"
        subtitle="Each run carries only encrypted pay, tax and net handles. Approval, budget proof and execution stay visible to the people who need them."
        actions={
          <>
            <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
              Refresh
            </Button>
            {canMake && (
              <Button variant="primary" icon="plus" onClick={() => setDraftModal(true)}>
                New payroll run
              </Button>
            )}
          </>
        }
      />

      {state.loading && !state.data ? (
        <LoadingBlock label="Loading payroll runs…" />
      ) : state.error && !state.data ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : (
        <>
          <div className="panel panel--flush">
            <div className="panel__tabs">
              <Tabs
                tabs={TABS.map((item) => ({ id: item.id, label: item.label, count: counts[item.id] }))}
                active={tab}
                onChange={(id) => setTab(id as TabId)}
              />
            </div>

            {filtered.length === 0 ? (
              <EmptyState
                icon="clipboard"
                title={tab === "ALL" ? "No payroll runs yet" : `No runs are ${TABS.find((item) => item.id === tab)?.label.toLowerCase()}`}
                description={
                  tab === "ALL"
                    ? "Create a payroll run on-chain with encrypted amounts, record its handles through the API, and track it here through approval, budget check and execution."
                    : "Try another status filter to see the rest of your payroll history."
                }
                action={
                  tab === "ALL" && canMake ? (
                    <Button variant="secondary" size="sm" icon="plus" onClick={() => setDraftModal(true)}>
                      New payroll run
                    </Button>
                  ) : tab !== "ALL" ? (
                    <Button variant="secondary" size="sm" onClick={() => setTab("ALL")}>
                      Show all runs
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Run</th>
                      <th>Period</th>
                      <th>Status</th>
                      <th>Total net pay</th>
                      <th>Budget proof</th>
                      <th>Created</th>
                      <th aria-label="Open run" />
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((run) => (
                      <tr key={run.id} className="is-clickable" onClick={() => navigate(`/payroll/${run.id}`)}>
                        <td>
                          <div className="cell-strong">{run.label}</div>
                          <div className="cell-sub mono">{run.onchainRunId.slice(0, 12)}…</div>
                        </td>
                        <td className="cell-muted nowrap">{periodLabel(run.periodStart, run.periodEnd)}</td>
                        <td>
                          <StatusPill status={run.status} dot />
                        </td>
                        <td>
                          <EncryptedValue value={run.totalNetHandle} />
                        </td>
                        <td>
                          {run.budgetPassed === true ? (
                            <span className="pill pill--emerald pill--dot">Passed</span>
                          ) : run.budgetPassed === false ? (
                            <span className="pill pill--red pill--dot">Failed</span>
                          ) : (
                            <span className="pill pill--neutral">Not certified</span>
                          )}
                        </td>
                        <td className="cell-muted nowrap">{formatDate(run.createdAt)}</td>
                        <td className="cell-action">
                          <Icon name="chevronRight" size={16} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <section className="panel panel--lifecycle">
            <div className="lifecycle-head">
              <span className="lifecycle-head__icon">
                <Icon name="layers" size={18} />
              </span>
              <div>
                <h2 className="section-title">How a run moves</h2>
                <p className="section-sub">Maker-checker and the 1-bit budget proof gate every payment.</p>
              </div>
            </div>
            <ol className="lifecycle-steps">
              <li>
                <span>1</span>
                <div>
                  <strong>Draft</strong>
                  <p>Maker records encrypted handles. Nobody has approved or paid anything yet.</p>
                </div>
              </li>
              <li>
                <span>2</span>
                <div>
                  <strong>Awaiting approval</strong>
                  <p>An OWNER or APPROVER — never the maker — approves or rejects with a note.</p>
                </div>
              </li>
              <li>
                <span>3</span>
                <div>
                  <strong>Budget check</strong>
                  <p>An encrypted 1-bit proof is requested and certified. Only pass/fail is learned.</p>
                </div>
              </li>
              <li>
                <span>4</span>
                <div>
                  <strong>Certified → Executed</strong>
                  <p>Only a passing run can execute. Payslips then become disclosable by their employee.</p>
                </div>
              </li>
            </ol>
          </section>
        </>
      )}

      <EncryptedDraftModal
        open={draftModal}
        onClose={() => setDraftModal(false)}
        kind="payroll"
        onOpenExisting={() => setDraftModal(false)}
      />
    </>
  );
}
