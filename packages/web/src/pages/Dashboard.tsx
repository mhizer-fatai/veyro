import { useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { APP_CONFIG } from "../lib/config";
import { formatDate, periodLabel, roleLabel, timeAgo } from "../lib/format";
import { navigate, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Approval, Auditor, Employee, Invoice, Member, Paged, PayrollRun, PayrollRunStatus, Vendor } from "../lib/types";
import { Icon, type IconName } from "../components/Icon";
import { EncryptedDraftModal } from "../components/dialogs";
import {
  Button,
  EmptyState,
  EncryptedValue,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  ProgressRing,
  RolePill,
  SectionHeader,
  StatusPill,
  TxLink,
  type Tone,
} from "../components/ui";

interface OverviewData {
  runs: Paged<PayrollRun>;
  invoices: Paged<Invoice>;
  employees: Paged<Employee>;
  vendors: Paged<Vendor>;
  auditors: Auditor[];
  pending: Paged<Approval>;
  members: Member[];
}

const RUN_STEPS: Array<{ label: string; statuses: PayrollRunStatus[] }> = [
  { label: "Draft", statuses: ["DRAFT"] },
  { label: "Approval", statuses: ["AWAITING_APPROVAL"] },
  { label: "Budget check", statuses: ["PENDING_BUDGET_CHECK", "CERTIFIED"] },
  { label: "Certified", statuses: ["CERTIFIED"] },
  { label: "Executed", statuses: ["EXECUTED"] },
];

function runStepIndex(status: PayrollRunStatus): number {
  switch (status) {
    case "DRAFT":
      return 0;
    case "AWAITING_APPROVAL":
      return 1;
    case "PENDING_BUDGET_CHECK":
      return 2;
    case "CERTIFIED":
      return 3;
    case "EXECUTED":
      return 5;
    default:
      return -1;
  }
}

function runIsActive(run: PayrollRun): boolean {
  return run.status === "DRAFT" || run.status === "AWAITING_APPROVAL" || run.status === "PENDING_BUDGET_CHECK" || run.status === "CERTIFIED";
}

function StatCard({
  label,
  value,
  caption,
  icon,
  tone = "default",
}: {
  label: string;
  value: string | number;
  caption: string;
  icon: IconName;
  tone?: "default" | "amber" | "emerald" | "navy";
}) {
  return (
    <article className={`stat-card stat-card--${tone}`}>
      <div className="stat-card__top">
        <span className="stat-card__label">{label}</span>
        <span className="stat-card__icon" aria-hidden="true">
          <Icon name={icon} size={17} />
        </span>
      </div>
      <div className="stat-card__value">{value}</div>
      <div className="stat-card__caption">{caption}</div>
    </article>
  );
}

export function Dashboard() {
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const org = currentOrg!;
  const role = org.role;
  const canMake = role === "OWNER" || role === "OPS_ADMIN";
  const [draftModal, setDraftModal] = useState<null | "payroll" | "invoice">(null);

  const state = useLoad<OverviewData>(async () => {
    const [runs, invoices, employees, vendors, auditors, pending, members] = await Promise.all([
      api.payroll.list(orgId, { limit: 5 }),
      api.invoices.list(orgId, { limit: 5 }),
      api.employees.list(orgId, { limit: 1 }),
      api.vendors.list(orgId, { limit: 1 }),
      api.compliance.listAuditors(orgId),
      api.approvals.list(orgId, { status: "PENDING", limit: 4 }),
      api.orgs.listMembers(orgId),
    ]);
    return {
      runs,
      invoices,
      employees,
      vendors,
      auditors: auditors.auditors,
      pending,
      members: members.members,
    };
  }, [orgId]);

  const data = state.data;
  const approvedAuditors = data ? data.auditors.filter((auditor) => auditor.approved) : [];

  const checklist: Array<{ label: string; done: boolean; to: string; action: string; hint: string }> = data
    ? [
        { label: "Create your workspace", done: true, to: "/settings", action: "Settings", hint: "Named, localized and owned by you." },
        {
          label: "Add a second signer",
          done:
            data.members.filter(
              (member) => member.status === "ACTIVE" && (member.role === "OWNER" || member.role === "APPROVER" || member.role === "OPS_ADMIN"),
            ).length > 1,
          to: "/team",
          action: "Add",
          hint: "Approver or ops admin — maker-checker needs two people.",
        },
        { label: "Add an employee to payroll", done: data.employees.total > 0, to: "/employees", action: "Add", hint: "They get portal access automatically." },
        { label: "Add a vendor to pay", done: data.vendors.total > 0, to: "/vendors", action: "Add", hint: "WHT rate is applied to their invoices." },
        { label: "Approve an auditor", done: approvedAuditors.length > 0, to: "/compliance", action: "Approve", hint: "Auditors only see records you grant." },
        {
          label: "Attach on-chain contracts",
          done: Boolean(org.payrollVaultAddress && org.invoicePayAddress),
          to: "/settings",
          action: "Attach",
          hint: "Payroll vault and invoice pay addresses.",
        },
      ]
    : [];
  const doneCount = checklist.filter((item) => item.done).length;

  const activeRun = data
    ? data.runs.items.find(runIsActive) ?? null
    : null;

  const greetingName = user?.displayName?.split(" ")[0] ?? null;

  let body: ReactNode;
  if (state.loading && !data) {
    body = <LoadingBlock label="Loading your command center…" />;
  } else if (state.error && !data) {
    body = <ErrorBlock message={state.error} onRetry={state.reload} />;
  } else if (data) {
    const activeIndex = activeRun ? runStepIndex(activeRun.status) : -1;
    const pendingTotal = data.pending.total;
    const awaiting = data.runs.items.filter((run) => run.status === "AWAITING_APPROVAL").length;
    const executed = data.runs.items.filter((run) => run.status === "EXECUTED").length;

    body = (
      <>
        <div className="dash-privacy">
          <span className="dash-privacy__icon" aria-hidden="true">
            <Icon name="shieldCheck" size={17} />
          </span>
          <p>
            <strong>Privacy is on by default.</strong> Every amount on this page is an FHE ciphertext handle. Veyro's
            backend stores zero plaintext amounts — only counterparties, statuses and approvals are visible.
          </p>
          <span className="dash-privacy__net">
            <span className="pill pill--emerald pill--dot">{APP_CONFIG.tokens.confidentialSymbol}</span>
            <span className="dash-privacy__chain">{APP_CONFIG.networkShort} · {APP_CONFIG.chainId}</span>
          </span>
        </div>

        <div className="stat-grid">
          <StatCard
            label="Payroll runs"
            value={data.runs.total}
            caption={`${awaiting} awaiting approval · ${executed} executed recently`}
            icon="clipboard"
            tone="navy"
          />
          <StatCard
            label="People on payroll"
            value={data.employees.total}
            caption={`${data.vendors.total} vendor${data.vendors.total === 1 ? "" : "s"} in directory`}
            icon="users"
            tone="emerald"
          />
          <StatCard
            label="Pending approvals"
            value={pendingTotal}
            caption={pendingTotal > 0 ? "Maker-checker review needed" : "Nothing is waiting on review"}
            icon="inbox"
            tone={pendingTotal > 0 ? "amber" : "default"}
          />
          <StatCard
            label="Approved auditors"
            value={approvedAuditors.length}
            caption="Record-scoped access only"
            icon="shieldCheck"
            tone={approvedAuditors.length > 0 ? "emerald" : "default"}
          />
        </div>

        <div className="dash-grid">
          <div className="dash-main">
            <section className="panel">
              <SectionHeader
                title="Active payroll run"
                subtitle="The run that most needs attention right now."
                action={
                  <a className="text-link" href="#/payroll">
                    All runs <Icon name="arrowRight" size={13} />
                  </a>
                }
              />
              {activeRun ? (
                <div className="run-focus">
                  <div className="run-focus__top">
                    <div>
                      <div className="run-focus__title-row">
                        <h3>{activeRun.label}</h3>
                        <StatusPill status={activeRun.status} />
                      </div>
                      <p className="run-focus__meta">
                        {periodLabel(activeRun.periodStart, activeRun.periodEnd)} · created {timeAgo(activeRun.createdAt)}
                      </p>
                    </div>
                    <Button variant="primary" size="sm" icon="arrowRight" onClick={() => navigate(`/payroll/${activeRun.id}`)}>
                      Open run
                    </Button>
                  </div>

                  {activeRun.status === "CANCELLED" || activeRun.status === "EXECUTED" ? null : (
                    <ol className="run-steps">
                      {RUN_STEPS.map((step, index) => {
                        const stateClass =
                          activeIndex === 5 || index < activeIndex
                            ? "is-done"
                            : index === activeIndex
                              ? "is-current"
                              : activeRun.status === "CERTIFIED" && index === 2
                                ? "is-done"
                                : "";
                        return (
                          <li key={step.label} className={`run-step ${stateClass}`}>
                            <span className="run-step__dot">{index < activeIndex || activeIndex === 5 ? <Icon name="check" size={11} /> : index + 1}</span>
                            <span className="run-step__label">{step.label}</span>
                          </li>
                        );
                      })}
                    </ol>
                  )}

                  <div className="run-focus__handles">
                    <div className="handle-cell">
                      <span>Total gross</span>
                      <EncryptedValue value={activeRun.totalGrossHandle} />
                    </div>
                    <div className="handle-cell">
                      <span>Total tax withheld</span>
                      <EncryptedValue value={activeRun.totalTaxHandle} />
                    </div>
                    <div className="handle-cell">
                      <span>Total net pay</span>
                      <EncryptedValue value={activeRun.totalNetHandle} />
                    </div>
                    <div className="handle-cell">
                      <span>Budget proof</span>
                      {activeRun.budgetPassed === true ? (
                        <span className="pill pill--emerald pill--dot">Passed</span>
                      ) : activeRun.budgetPassed === false ? (
                        <span className="pill pill--red pill--dot">Failed</span>
                      ) : (
                        <span className="pill pill--neutral">Not certified</span>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <EmptyState
                  icon="clipboard"
                  title="No active payroll run"
                  description="Runs created and encrypted on-chain show up here with their approval, budget check and execution progress."
                  action={
                    canMake ? (
                      <Button variant="secondary" size="sm" icon="plus" onClick={() => setDraftModal("payroll")}>
                        New payroll run
                      </Button>
                    ) : (
                      <a className="text-link" href="#/approvals">
                        Review approvals <Icon name="arrowRight" size={13} />
                      </a>
                    )
                  }
                />
              )}
            </section>

            <section className="panel">
              <SectionHeader
                title="Recent payroll runs"
                subtitle="Encrypted totals, public statuses."
                action={
                  <a className="text-link" href="#/payroll">
                    View all <Icon name="arrowRight" size={13} />
                  </a>
                }
              />
              {data.runs.items.length === 0 ? (
                <EmptyState icon="clipboard" title="No payroll runs yet" description="Once a run is recorded it will appear here." />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Run</th>
                        <th>Period</th>
                        <th>Status</th>
                        <th>Net pay (encrypted)</th>
                        <th aria-label="Open" />
                      </tr>
                    </thead>
                    <tbody>
                      {data.runs.items.map((run) => (
                        <tr key={run.id} className="is-clickable" onClick={() => navigate(`/payroll/${run.id}`)}>
                          <td>
                            <div className="cell-strong">{run.label}</div>
                            <div className="cell-sub mono">{run.onchainRunId.slice(0, 10)}…</div>
                          </td>
                          <td className="cell-muted">{periodLabel(run.periodStart, run.periodEnd)}</td>
                          <td>
                            <StatusPill status={run.status} dot />
                          </td>
                          <td>
                            <EncryptedValue value={run.totalNetHandle} />
                          </td>
                          <td className="cell-action">
                            <Icon name="chevronRight" size={16} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel">
              <SectionHeader
                title="Recent invoices"
                subtitle="Vendor bills with encrypted amounts."
                action={
                  <a className="text-link" href="#/invoices">
                    View all <Icon name="arrowRight" size={13} />
                  </a>
                }
              />
              {data.invoices.items.length === 0 ? (
                <EmptyState icon="receipt" title="No invoices yet" description="Encrypted vendor invoices will appear here as soon as they are recorded." />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Invoice</th>
                        <th>Due date</th>
                        <th>Status</th>
                        <th>Amount (encrypted)</th>
                        <th aria-label="Open" />
                      </tr>
                    </thead>
                    <tbody>
                      {data.invoices.items.map((invoice) => (
                        <tr key={invoice.id} className="is-clickable" onClick={() => navigate(`/invoices/${invoice.id}`)}>
                          <td>
                            <div className="cell-strong">{invoice.invoiceNumber}</div>
                            <div className="cell-sub mono">{invoice.onchainInvoiceId.slice(0, 10)}…</div>
                          </td>
                          <td className="cell-muted">{formatDate(invoice.dueDate)}</td>
                          <td>
                            <StatusPill status={invoice.status} dot />
                          </td>
                          <td>
                            <EncryptedValue value={invoice.amountHandle} />
                          </td>
                          <td className="cell-action">
                            <Icon name="chevronRight" size={16} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <div className="dash-side">
            <section className="panel panel--checklist">
              <div className="checklist__head">
                <div>
                  <h2 className="section-title">Launch checklist</h2>
                  <p className="section-sub">
                    {doneCount === checklist.length ? "Your workspace is fully set up." : `${checklist.length - doneCount} step${checklist.length - doneCount === 1 ? "" : "s"} to a live run.`}
                  </p>
                </div>
                <ProgressRing done={doneCount} total={checklist.length} size={56} stroke={5} />
              </div>
              <ul className="checklist">
                {checklist.map((item) => (
                  <li key={item.label} className={`checklist__item ${item.done ? "is-done" : ""}`}>
                    <span className="checklist__mark" aria-hidden="true">
                      {item.done ? <Icon name="check" size={13} /> : null}
                    </span>
                    <div className="checklist__text">
                      <strong>{item.label}</strong>
                      <small>{item.hint}</small>
                    </div>
                    {item.done ? (
                      <span className="checklist__done">Done</span>
                    ) : (
                      <a className="checklist__link" href={`#${item.to}`}>
                        {item.action}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            <section className="panel">
              <SectionHeader
                title="Awaiting review"
                action={
                  <a className="text-link" href="#/approvals">
                    All <Icon name="arrowRight" size={13} />
                  </a>
                }
              />
              {data.pending.items.length === 0 ? (
                <div className="mini-empty">
                  <Icon name="checkCircle" size={18} />
                  <p>No approvals waiting. Maker-checker is armed for the next request.</p>
                </div>
              ) : (
                <ul className="mini-list">
                  {data.pending.items.map((approval) => (
                    <li key={approval.id}>
                      <button type="button" className="mini-item" onClick={() => navigate("/approvals")}>
                        <span className={`approval-icon approval-icon--${approval.entityType === "PAYROLL_RUN" ? "navy" : "mint"}`}>
                          <Icon name={approval.entityType === "PAYROLL_RUN" ? "clipboard" : "receipt"} size={15} />
                        </span>
                        <span className="mini-item__text">
                          <strong>{approval.entity?.label ?? (approval.entityType === "PAYROLL_RUN" ? "Payroll run" : "Invoice")}</strong>
                          <small>{approval.entityType === "PAYROLL_RUN" ? "Payroll run" : "Invoice"} · {timeAgo(approval.createdAt)}</small>
                        </span>
                        <Icon name="chevronRight" size={15} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="panel">
              <SectionHeader
                title="Approved auditors"
                action={
                  <a className="text-link" href="#/compliance">
                    Manage <Icon name="arrowRight" size={13} />
                  </a>
                }
              />
              {approvedAuditors.length === 0 ? (
                <div className="mini-empty">
                  <Icon name="shieldCheck" size={18} />
                  <p>
                    No auditors approved yet. Approve a wallet to let it read records you grant, nothing more.
                  </p>
                </div>
              ) : (
                <ul className="auditor-list">
                  {approvedAuditors.slice(0, 4).map((auditor) => (
                    <li key={auditor.auditorWallet}>
                      <span className="avatar avatar--amber avatar--sm">
                        {(auditor.displayName ?? auditor.firm ?? auditor.auditorWallet.slice(2, 4)).slice(0, 2).toUpperCase()}
                      </span>
                      <div>
                        <strong>{auditor.displayName ?? "External auditor"}</strong>
                        <small>{auditor.firm ?? `${auditor.auditorWallet.slice(0, 6)}…${auditor.auditorWallet.slice(-4)}`}</small>
                      </div>
                      <span className={`pill pill--${"emerald" as Tone}`}>Approved</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="panel panel--role">
              <SectionHeader title="Your role" subtitle={`Signed in as ${roleLabel(role)}.`} />
              <div className="role-card">
                <RolePill role={role} />
                <p>
                  {role === "OWNER" &&
                    "You own this workspace: manage members, approve auditors and attach contracts. Approvals use maker-checker — you can never approve a request you created yourself."}
                  {role === "APPROVER" &&
                    "You review payroll runs and invoices, record budget checks and certify the 1-bit proof. You cannot approve requests you made yourself."}
                  {role === "OPS_ADMIN" &&
                    "You add employees and vendors, and create and submit payroll runs and invoices. A separate approver must sign off, and you only manage requests you created."}
                </p>
                {activeRun?.txHashExecuted && (
                  <p className="role-card__tx">
                    Last executed run tx <TxLink hash={activeRun.txHashExecuted} />
                  </p>
                )}
              </div>
            </section>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Command center"
        title="Finance & Payroll Command Center"
        subtitle={
          <>
            {greetingName ? `Welcome back, ${greetingName}.` : "Welcome back."} Here's {org.name}'s live snapshot —
            statuses, approvals and audit trails stay visible while every amount stays encrypted.
          </>
        }
        actions={
          canMake ? (
            <>
              <Button variant="secondary" icon="receipt" onClick={() => setDraftModal("invoice")}>
                New invoice
              </Button>
              <Button variant="primary" icon="plus" onClick={() => setDraftModal("payroll")}>
                New payroll run
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" icon="clipboard" onClick={() => navigate("/payroll")}>
                Payroll runs
              </Button>
              <Button variant="primary" icon="inbox" onClick={() => navigate("/approvals")}>
                Review approvals
              </Button>
            </>
          )
        }
      />
      {body}

      <EncryptedDraftModal
        open={draftModal !== null}
        onClose={() => setDraftModal(null)}
        kind={draftModal ?? "payroll"}
        onOpenExisting={() => navigate(draftModal === "invoice" ? "/invoices" : "/payroll")}
      />
    </>
  );
}
