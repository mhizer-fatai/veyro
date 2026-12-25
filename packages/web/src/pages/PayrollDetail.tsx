import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import {
  disclosureStatus,
  formatBps,
  formatDate,
  formatDateTime,
  periodLabel,
  shortAddress,
  timeAgo,
} from "../lib/format";
import { navigate, useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Auditor, AuditorGrant, Disclosure, Employee, PayrollRunDetail } from "../lib/types";
import { Icon } from "../components/Icon";
import { ConfirmModal, useToast } from "../components/Modal";
import { AuditorGrantModal, DisclosureModal, LifecycleModal, type LifecycleMode, type LifecyclePayload } from "../components/dialogs";
import {
  AlertBanner,
  Button,
  CopyButton,
  EncryptedValue,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionHeader,
  StatusPill,
  TxLink,
} from "../components/ui";

interface DetailData {
  detail: PayrollRunDetail;
  employees: Employee[];
  auditors: Auditor[];
  grants: AuditorGrant[];
  disclosures: Disclosure[];
}

const MAKER_ROLES = new Set(["OWNER", "OPS_ADMIN"]);

export function PayrollDetail({ runId }: { runId: string }) {
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const role = currentOrg!.role;
  const toast = useToast();

  const state = useLoad<DetailData>(async () => {
    const [detail, employees, auditors, grants, disclosures] = await Promise.all([
      api.payroll.get(orgId, runId),
      api.employees.list(orgId, { limit: 100 }),
      api.compliance.listAuditors(orgId),
      api.compliance.listGrants(orgId, { entityType: "PAYROLL_RUN", entityId: runId }),
      api.payroll.listDisclosures(orgId, runId),
    ]);
    return {
      detail,
      employees: employees.items,
      auditors: auditors.auditors,
      grants: grants.grants,
      disclosures: disclosures.items,
    };
  }, [orgId, runId]);

  useDocumentTitle(state.data ? `Payroll · ${state.data.detail.run.label}` : "Payroll run");

  const [busy, setBusy] = useState<string | null>(null);
  const [lifecycleMode, setLifecycleMode] = useState<LifecycleMode | null>(null);
  const [grantOpen, setGrantOpen] = useState(false);
  const [disclosurePosition, setDisclosurePosition] = useState<number | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<Disclosure | null>(null);

  if (state.loading && !state.data) {
    return (
      <>
        <div className="detail-top">
          <a className="back-link" href="#/payroll">
            <Icon name="chevronLeft" size={15} /> Payroll runs
          </a>
        </div>
        <LoadingBlock label="Loading payroll run…" />
      </>
    );
  }

  if (state.error && !state.data) {
    return (
      <>
        <div className="detail-top">
          <a className="back-link" href="#/payroll">
            <Icon name="chevronLeft" size={15} /> Payroll runs
          </a>
        </div>
        <ErrorBlock message={state.error} onRetry={state.reload} />
      </>
    );
  }

  if (!state.data) return null;

  const { detail, employees, auditors, grants, disclosures } = state.data;
  const { run, payslips } = detail;
  const userId = user?.id ?? "";
  const myWallet = (user?.walletAddress ?? "").toLowerCase();

  const isOwner = role === "OWNER";
  const isApprover = role === "APPROVER";
  const isMakerRole = MAKER_ROLES.has(role);
  const isOperator = isMakerRole || isApprover;
  const createdByMe = run.createdBy === userId;
  const canManage = isOwner || (role === "OPS_ADMIN" && createdByMe);
  const canDecide = (isOwner || isApprover) && !createdByMe;

  const canSubmit = canManage && run.status === "DRAFT";
  const cancellable = ["DRAFT", "AWAITING_APPROVAL", "PENDING_BUDGET_CHECK", "CERTIFIED"];
  const canCancel = canManage && cancellable.includes(run.status);
  const canRequestBudget = isOperator && run.status === "PENDING_BUDGET_CHECK" && !run.txHashBudgetRequested && run.budgetPassed === null;
  const canCertify =
    isOperator && run.status === "PENDING_BUDGET_CHECK" && Boolean(run.txHashBudgetRequested) && run.budgetPassed === null;
  const canExecute = isMakerRole && run.status === "CERTIFIED" && run.budgetPassed === true;
  const canSharePayslip = run.status === "EXECUTED" && payslips.some((payslip) => payslip.walletAddress.toLowerCase() === myWallet);

  const employeeByWallet = new Map(employees.map((employee) => [employee.walletAddress.toLowerCase(), employee]));
  const payslipById = new Map(payslips.map((payslip) => [payslip.id, payslip]));
  const auditorByWallet = new Map(auditors.map((auditor) => [auditor.auditorWallet.toLowerCase(), auditor]));

  const runAction = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(success);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const cancelRun = async () => {
    setBusy("cancel");
    try {
      await api.payroll.cancel(orgId, run.id);
      toast.success("Payroll run cancelled. Any pending approval was closed.");
      setCancelOpen(false);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const revokeDisclosure = async () => {
    if (!revokeTarget) return;
    setBusy("revoke");
    try {
      await api.compliance.revokeDisclosure(orgId, revokeTarget.id);
      toast.success("Disclosure revoked — the viewer can no longer decrypt it.");
      setRevokeTarget(null);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const submitLifecycle = async (payload: LifecyclePayload) => {
    if (!lifecycleMode) return;
    if (lifecycleMode === "budget-check") {
      await api.payroll.budgetCheck(orgId, run.id, payload.txHash);
      toast.success("Budget check request recorded.");
    } else if (lifecycleMode === "certify") {
      await api.payroll.certify(orgId, run.id, {
        passed: payload.passed === true,
        txHash: payload.txHash,
        ...(payload.withinBudgetHandle ? { withinBudgetHandle: payload.withinBudgetHandle } : {}),
      });
      toast.success(
        payload.passed
          ? "Budget proof certified — the run can now be executed."
          : "Budget proof failure recorded. The run cannot execute.",
      );
    } else if (lifecycleMode === "execute") {
      await api.payroll.execute(orgId, run.id, {
        txHash: payload.txHash,
        ...(payload.taxEscrowHandle ? { taxEscrowHandle: payload.taxEscrowHandle } : {}),
        ...(payload.totalNetHandle ? { totalNetHandle: payload.totalNetHandle } : {}),
        ...(payload.totalTaxHandle ? { totalTaxHandle: payload.totalTaxHandle } : {}),
      });
      toast.success("Payroll execution recorded. Payslips can now be selectively disclosed.");
    }
    state.reload();
  };

  const submitDisclosure = async (payload: {
    onchainGrantId: string;
    viewerWallet: string;
    label?: string;
    expiresAt: string;
    txHashGranted?: string;
  }) => {
    if (disclosurePosition === null) return;
    await api.payroll.createPayslipDisclosure(orgId, run.id, disclosurePosition, payload);
    toast.success(`Payslip #${disclosurePosition} shared with ${shortAddress(payload.viewerWallet)}.`);
    state.reload();
  };

  const activeDisclosures = disclosures.filter((disclosure) => disclosure.revokedAt === null).length;
  const activeGrants = grants.length;

  const trail: Array<{ label: string; hash: string | null; icon: "link" | "shieldCheck" | "send" | "ban" | "activity" }> = [
    { label: "Run created", hash: run.txHashCreated, icon: "link" },
    { label: "Budget check requested", hash: run.txHashBudgetRequested, icon: "activity" },
    { label: "Budget proof certified", hash: run.txHashBudgetCertified, icon: "shieldCheck" },
    { label: "Payroll executed", hash: run.txHashExecuted, icon: "send" },
    { label: "Run cancelled", hash: run.txHashCancelled, icon: "ban" },
  ];

  return (
    <>
      <div className="detail-top">
        <a className="back-link" href="#/payroll">
          <Icon name="chevronLeft" size={15} /> Payroll runs
        </a>
      </div>

      <PageHeader
        eyebrow="Payroll run"
        title={
          <span className="title-with-pill">
            {run.label} <StatusPill status={run.status} dot />
          </span>
        }
        subtitle={
          <>
            {periodLabel(run.periodStart, run.periodEnd)} · created {timeAgo(run.createdAt)} by{" "}
            {createdByMe ? "you" : `user ${run.createdBy?.slice(0, 8) ?? "—"}`} ·{" "}
            <span className="mono">{shortAddress(run.onchainRunId, 10, 6)}</span>
          </>
        }
        actions={
          <>
            {run.status === "AWAITING_APPROVAL" && canDecide && (
              <Button variant="primary" icon="inbox" onClick={() => navigate("/approvals")}>
                Review approval
              </Button>
            )}
            {canSubmit && (
              <Button
                variant="primary"
                icon="send"
                loading={busy === "submit"}
                onClick={() =>
                  void runAction("submit", () => api.payroll.submit(orgId, run.id), "Submitted for approval — an approver must now review it.")
                }
              >
                Submit for approval
              </Button>
            )}
            {canRequestBudget && (
              <Button variant="primary" icon="activity" onClick={() => setLifecycleMode("budget-check")}>
                Record budget check
              </Button>
            )}
            {canCertify && (
              <Button variant="primary" icon="shieldCheck" onClick={() => setLifecycleMode("certify")}>
                Certify budget proof
              </Button>
            )}
            {canExecute && (
              <Button variant="primary" icon="send" onClick={() => setLifecycleMode("execute")}>
                Record execution
              </Button>
            )}
            {canCancel && (
              <Button variant="ghost" icon="ban" onClick={() => setCancelOpen(true)} disabled={busy !== null}>
                Cancel run
              </Button>
            )}
          </>
        }
      />

      {run.status === "CANCELLED" && (
        <AlertBanner tone="amber" icon="ban">
          <div>
            <strong>This payroll run was cancelled.</strong>
            <p>No funds moved. Any pending approval for it was closed automatically.</p>
          </div>
        </AlertBanner>
      )}

      {run.status === "AWAITING_APPROVAL" && (
        <AlertBanner tone="amber" icon="clock">
          <div>
            <strong>Waiting on a second pair of eyes.</strong>
            <p>
              An OWNER or APPROVER who is not the maker must approve or reject this run.{" "}
              {createdByMe && "You created it, so another approver must decide."}
              {role === "OPS_ADMIN" && !createdByMe && " Only the ops admin who created a run can submit or cancel it."}
            </p>
          </div>
        </AlertBanner>
      )}

      {run.budgetPassed === false && (
        <AlertBanner tone="red" icon="alertTriangle">
          <div>
            <strong>The 1-bit budget proof failed for this run.</strong>
            <p>It cannot be executed. The maker should cancel it and rebuild a run with a smaller total.</p>
          </div>
        </AlertBanner>
      )}

      <div className="detail-grid">
        <div className="detail-main">
          {/* ------------------------------------------------ Encrypted totals */}
          <section className="panel">
            <SectionHeader
              title="Encrypted totals"
              subtitle="These are FHE ciphertext handles. Veyro cannot read them, and neither can the network."
            />
            {[run.totalGrossHandle, run.totalTaxHandle, run.totalNetHandle, run.withinBudgetHandle, run.taxEscrowHandle].every(
              (handle) => !handle,
            ) ? (
              <div className="mini-empty">
                <Icon name="lock" size={18} />
                <p>No encrypted handles have been recorded for this run yet.</p>
              </div>
            ) : (
              <div className="handle-grid handle-grid--3">
                <div className="handle-cell">
                  <span>Total gross</span>
                  <EncryptedValue value={run.totalGrossHandle} />
                </div>
                <div className="handle-cell">
                  <span>Total tax withheld</span>
                  <EncryptedValue value={run.totalTaxHandle} />
                </div>
                <div className="handle-cell">
                  <span>Total net pay</span>
                  <EncryptedValue value={run.totalNetHandle} />
                </div>
                <div className="handle-cell">
                  <span>Within-budget handle</span>
                  <EncryptedValue value={run.withinBudgetHandle} />
                </div>
                {run.taxEscrowHandle && (
                  <div className="handle-cell">
                    <span>Tax escrow (encrypted)</span>
                    <EncryptedValue value={run.taxEscrowHandle} />
                  </div>
                )}
                <div className="handle-cell">
                  <span>Budget proof result</span>
                  {run.budgetPassed === true ? (
                    <span className="pill pill--emerald pill--dot">Passed</span>
                  ) : run.budgetPassed === false ? (
                    <span className="pill pill--red pill--dot">Failed</span>
                  ) : (
                    <span className="pill pill--neutral">Not certified</span>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* ----------------------------------------------------------- Payslips */}
          <section className="panel">
            <SectionHeader
              title={`Payslips (${payslips.length})`}
              subtitle="Employee names and withheld rates are visible. Gross, tax and net stay encrypted per payslip."
            />
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Employee</th>
                    <th>Withheld</th>
                    <th>Gross</th>
                    <th>Tax</th>
                    <th>Net</th>
                    {canSharePayslip && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {payslips.map((payslip) => {
                    const employee = employeeByWallet.get(payslip.walletAddress.toLowerCase());
                    const mine = payslip.walletAddress.toLowerCase() === myWallet;
                    return (
                      <tr key={payslip.id}>
                        <td className="cell-muted">{payslip.position}</td>
                        <td>
                          <div className="cell-strong">
                            {employee?.fullName ?? "Directory employee"}
                            {mine && <span className="you-tag">You</span>}
                          </div>
                          <div className="cell-sub mono" title={payslip.walletAddress}>
                            {shortAddress(payslip.walletAddress, 6, 4)}
                          </div>
                        </td>
                        <td className="cell-muted nowrap">{formatBps(payslip.taxBps)}</td>
                        <td>
                          <EncryptedValue value={payslip.grossHandle} />
                        </td>
                        <td>
                          <EncryptedValue value={payslip.taxHandle} />
                        </td>
                        <td>
                          <EncryptedValue value={payslip.netHandle} />
                        </td>
                        {canSharePayslip && (
                          <td className="cell-action">
                            {mine ? (
                              <Button variant="secondary" size="sm" icon="eye" onClick={() => setDisclosurePosition(payslip.position)}>
                                Share payslip
                              </Button>
                            ) : (
                              <span className="cell-muted">Employee shares</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* --------------------------------------------- Auditor access grants */}
          <section className="panel">
            <SectionHeader
              title={`Auditor access (${activeGrants})`}
              subtitle="Record-scoped read access granted to approved auditors. Each grant mirrors VeyroComplianceACL.grantAuditorAccess."
              action={
                isOperator ? (
                  <Button variant="secondary" size="sm" icon="plus" onClick={() => setGrantOpen(true)}>
                    Grant access
                  </Button>
                ) : undefined
              }
            />
            {grants.length === 0 ? (
              <div className="mini-empty">
                <Icon name="shieldCheck" size={18} />
                <p>
                  No auditor has access to this run yet. Grant it to an approved auditor to let them read this run —
                  and nothing else.
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Auditor</th>
                      <th>Wallet</th>
                      <th>On-chain grant tx</th>
                      <th>Granted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grants.map((grant) => {
                      const auditor = auditorByWallet.get(grant.auditorWallet.toLowerCase());
                      return (
                        <tr key={grant.id}>
                          <td>
                            <div className="cell-strong">{auditor?.displayName ?? auditor?.firm ?? "Approved auditor"}</div>
                            <div className="cell-sub">{auditor?.firm ?? "External auditor"}</div>
                          </td>
                          <td className="mono cell-muted">{shortAddress(grant.auditorWallet, 8, 6)}</td>
                          <td>
                            <TxLink hash={grant.txHash} />
                          </td>
                          <td className="cell-muted nowrap">{formatDate(grant.createdAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* ------------------------------------------------ Selective disclosures */}
          <section className="panel">
            <SectionHeader
              title={`Selective disclosures (${activeDisclosures})`}
              subtitle="An employee can share their own executed payslip with one wallet, for up to 365 days. Only the grantor can revoke it."
            />
            {disclosures.length === 0 ? (
              <div className="mini-empty">
                <Icon name="eye" size={18} />
                <p>
                  No disclosures yet. {run.status === "EXECUTED" ? "Employees can share a payslip from the table above." : "They become available once the run is EXECUTED."}
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Record</th>
                      <th>Viewer wallet</th>
                      <th>Label</th>
                      <th>Expires</th>
                      <th>Status</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {disclosures.map((disclosure) => {
                      const payslip = payslipById.get(disclosure.entityId);
                      const discState = disclosureStatus(disclosure);
                      const mine = disclosure.grantorWallet.toLowerCase() === myWallet;
                      return (
                        <tr key={disclosure.id}>
                          <td>
                            <div className="cell-strong">
                              Payslip {payslip ? `#${payslip.position}` : ""}
                            </div>
                            <div className="cell-sub">
                              {payslip ? employeeByWallet.get(payslip.walletAddress.toLowerCase())?.fullName ?? shortAddress(payslip.walletAddress) : "Payslip"}
                            </div>
                          </td>
                          <td className="mono cell-muted" title={disclosure.viewerWallet}>
                            {shortAddress(disclosure.viewerWallet, 8, 6)}
                          </td>
                          <td>{disclosure.label ?? <span className="muted">—</span>}</td>
                          <td className="cell-muted nowrap">{formatDateTime(disclosure.expiresAt)}</td>
                          <td>
                            <span className={`pill pill--${discState.tone} ${discState.active ? "pill--dot" : ""}`}>{discState.label}</span>
                          </td>
                          <td className="cell-action">
                            {mine && discState.active ? (
                              <Button variant="ghost" size="sm" icon="ban" onClick={() => setRevokeTarget(disclosure)}>
                                Revoke
                              </Button>
                            ) : (
                              <span className="cell-muted">{mine ? "—" : "Grantor revokes"}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* ----------------------------------------------------------- Side rail */}
        <aside className="detail-side">
          <section className="panel">
            <SectionHeader title="Run details" />
            <dl className="facts">
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusPill status={run.status} dot />
                </dd>
              </div>
              <div>
                <dt>Period</dt>
                <dd>{periodLabel(run.periodStart, run.periodEnd)}</dd>
              </div>
              <div>
                <dt>On-chain run id</dt>
                <dd className="fact-mono">
                  <span className="mono break">{run.onchainRunId}</span>
                  <CopyButton text={run.onchainRunId} label="Copy on-chain run id" />
                </dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{formatDateTime(run.createdAt)}</dd>
              </div>
              <div>
                <dt>Last updated</dt>
                <dd>{formatDateTime(run.updatedAt)}</dd>
              </div>
              {run.executedAt && (
                <div>
                  <dt>Executed</dt>
                  <dd>{formatDateTime(run.executedAt)}</dd>
                </div>
              )}
              <div>
                <dt>Created by</dt>
                <dd>{createdByMe ? "You" : <span className="mono">{run.createdBy?.slice(0, 8) ?? "—"}</span>}</dd>
              </div>
              <div>
                <dt>Approved by</dt>
                <dd>
                  {run.approvedBy === null ? (
                    <span className="muted">Not yet approved</span>
                  ) : run.approvedBy === userId ? (
                    "You"
                  ) : (
                    <span className="mono">{run.approvedBy.slice(0, 8)}</span>
                  )}
                </dd>
              </div>
            </dl>
          </section>

          <section className="panel">
            <SectionHeader title="On-chain trail" subtitle="Every step that touched a contract." />
            <ul className="trail">
              {trail.map((item) => (
                <li key={item.label} className={item.hash ? "is-set" : ""}>
                  <span className="trail__icon">
                    <Icon name={item.icon} size={14} />
                  </span>
                  <div className="trail__body">
                    <span className="trail__label">{item.label}</span>
                    {item.hash ? <TxLink hash={item.hash} /> : <span className="trail__empty">Not recorded</span>}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel panel--tip">
            <div className="tip">
              <span className="tip__icon">
                <Icon name="lock" size={16} />
              </span>
              <div>
                <strong>Why a 1-bit proof?</strong>
                <p>
                  Payroll must fit the approved budget without revealing totals. The contract decrypts a single
                  pass/fail bit; only a passing proof certifies the run for execution.
                </p>
              </div>
            </div>
          </section>
        </aside>
      </div>

      <LifecycleModal
        open={lifecycleMode !== null}
        onClose={() => setLifecycleMode(null)}
        mode={lifecycleMode ?? "budget-check"}
        onSubmit={submitLifecycle}
      />

      <AuditorGrantModal
        open={grantOpen}
        onClose={() => setGrantOpen(false)}
        auditors={auditors}
        entityLabel={`payroll run “${run.label}”`}
        onSubmit={async (input) => {
          await api.payroll.grantAuditor(orgId, run.id, input);
          toast.success("Auditor access granted for this run.");
          state.reload();
        }}
      />

      <DisclosureModal
        open={disclosurePosition !== null}
        onClose={() => setDisclosurePosition(null)}
        kind="payslip"
        subject={`payslip #${disclosurePosition ?? ""} of “${run.label}”`}
        onSubmit={submitDisclosure}
      />

      <ConfirmModal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        onConfirm={() => void cancelRun()}
        loading={busy === "cancel"}
        tone="danger"
        icon="ban"
        title="Cancel this payroll run?"
        confirmLabel="Cancel run"
        description={
          <>
            <p>
              <strong>{run.label}</strong> will be marked <strong>CANCELLED</strong> and any pending approval will be
              closed. This cannot be undone.
            </p>
            <p>No funds move and no encrypted amounts are affected.</p>
          </>
        }
      />

      <ConfirmModal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => void revokeDisclosure()}
        loading={busy === "revoke"}
        tone="danger"
        icon="ban"
        title="Revoke this disclosure?"
        confirmLabel="Revoke access"
        description={
          <p>
            <span className="mono">{shortAddress(revokeTarget?.viewerWallet, 8, 6)}</span> will immediately lose the
            ability to decrypt this payslip. You can grant a new disclosure later if needed.
          </p>
        }
      />
    </>
  );
}
