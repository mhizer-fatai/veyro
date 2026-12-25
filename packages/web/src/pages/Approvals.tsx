import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { shortAddress, timeAgo } from "../lib/format";
import { navigate, useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Approval, ApprovalEntity } from "../lib/types";
import { Icon } from "../components/Icon";
import { Modal, useToast } from "../components/Modal";
import {
  AlertBanner,
  Button,
  EmptyState,
  ErrorBlock,
  FormField,
  LoadingBlock,
  PageHeader,
  StatusPill,
  Tabs,
  Textarea,
} from "../components/ui";

type TabId = "PENDING" | "APPROVED" | "REJECTED" | "ALL";

function entityPath(approval: Approval): string | null {
  if (!approval.entity) return null;
  return approval.entityType === "PAYROLL_RUN" ? `/payroll/${approval.entityId}` : `/invoices/${approval.entityId}`;
}

function DecisionModal({
  approval,
  decision,
  onClose,
  onDone,
}: {
  approval: Approval;
  decision: "APPROVE" | "REJECT";
  onClose: () => void;
  onDone: (result: { entityType: ApprovalEntity; entityId: string; entityStatus: string }) => void;
}) {
  const { currentOrg } = useSession();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const approve = decision === "APPROVE";
  const isRun = approval.entityType === "PAYROLL_RUN";
  const label = approval.entity?.label ?? (isRun ? "this payroll run" : "this invoice");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (note.length > 500) {
      setError("Note must be 500 characters or fewer.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.approvals.decide(currentOrg!.id, approval.id, decision, note.trim() || undefined);
      onDone({ entityType: result.entityType, entityId: result.entityId, entityStatus: result.entityStatus });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      icon={approve ? "checkCircle" : "ban"}
      title={approve ? `Approve ${isRun ? "payroll run" : "invoice"}?` : `Reject ${isRun ? "payroll run" : "invoice"}?`}
      subtitle={
        approve
          ? isRun
            ? "The run moves to PENDING_BUDGET_CHECK. An operator then records the budget-check request and certifies the encrypted 1-bit proof."
            : "The invoice becomes APPROVED and can be paid by a maker."
          : `The ${isRun ? "run" : "invoice"} returns to DRAFT so the maker can revise it. A note helps them understand why.`
      }
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Back
          </Button>
          <Button
            variant={approve ? "primary" : "danger"}
            type="submit"
            form="decision-form"
            loading={busy}
            icon={approve ? "check" : "ban"}
          >
            {approve ? "Approve request" : "Reject request"}
          </Button>
        </>
      }
    >
      <form id="decision-form" className="form-stack" onSubmit={submit} noValidate>
        <div className="decision-summary">
          <span className={`approval-icon approval-icon--${isRun ? "navy" : "mint"}`}>
            <Icon name={isRun ? "clipboard" : "receipt"} size={17} />
          </span>
          <div>
            <strong>{label}</strong>
            <small>
              {isRun ? "Payroll run" : "Invoice"} · requested {timeAgo(approval.createdAt)}
            </small>
          </div>
        </div>
        <FormField
          label="Decision note"
          htmlFor="decision-note"
          hint="Optional. Stored on the approval and in the audit log — never include amounts."
        >
          <Textarea
            id="decision-note"
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={approve ? "e.g. Headcount checked against the roster." : "e.g. Please attach the revised PO."}
            maxLength={500}
            data-autofocus
          />
        </FormField>
        <p className="field__hint field__hint--counter">{note.length}/500</p>
        {error && <AlertBanner tone="red">{error}</AlertBanner>}
      </form>
    </Modal>
  );
}

export function Approvals() {
  useDocumentTitle("Approvals");
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const role = currentOrg!.role;
  const toast = useToast();

  const [tab, setTab] = useState<TabId>("PENDING");
  const [pendingDecision, setPendingDecision] = useState<{ approval: Approval; decision: "APPROVE" | "REJECT" } | null>(null);

  const state = useLoad<Approval[]>(async () => {
    const response = await api.approvals.list(orgId, { limit: 100 });
    return response.items;
  }, [orgId]);

  // Approvers often keep this inbox open while makers submit requests, so poll gently while visible.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") state.reload();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [state.reload]);

  const approvals = useMemo(
    () => [...(state.data ?? [])].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [state.data],
  );
  const counts = useMemo(() => {
    const map: Record<TabId, number> = { PENDING: 0, APPROVED: 0, REJECTED: 0, ALL: approvals.length };
    for (const approval of approvals) {
      if (approval.status === "PENDING") map.PENDING += 1;
      else if (approval.status === "APPROVED") map.APPROVED += 1;
      else if (approval.status === "REJECTED") map.REJECTED += 1;
    }
    return map;
  }, [approvals]);

  const filtered = approvals.filter((approval) => tab === "ALL" || approval.status === tab);
  const canDecideRole = role === "OWNER" || role === "APPROVER";

  return (
    <>
      <PageHeader
        eyebrow="Controls"
        title="Approvals"
        subtitle="Maker-checker in the open. Requests from payroll and accounts payable wait here for an OWNER or APPROVER — never the person who created them."
        actions={
          <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
            Refresh
          </Button>
        }
      />

      <div className="info-strip">
        <Icon name="shieldCheck" size={16} />
        <p>
          <strong>Nobody approves their own request.</strong> Approving a payroll run moves it to the 1-bit budget
          check; rejecting returns a run or invoice to DRAFT for the maker to revise.
        </p>
      </div>

      {state.loading && !state.data ? (
        <LoadingBlock label="Loading approvals…" />
      ) : state.error && !state.data ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : (
        <div className="panel panel--flush">
          <div className="panel__tabs">
            <Tabs
              tabs={[
                { id: "PENDING", label: "Pending", count: counts.PENDING },
                { id: "APPROVED", label: "Approved", count: counts.APPROVED },
                { id: "REJECTED", label: "Rejected", count: counts.REJECTED },
                { id: "ALL", label: "All", count: counts.ALL },
              ]}
              active={tab}
              onChange={(id) => setTab(id as TabId)}
            />
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={tab === "PENDING" ? "checkCircle" : "inbox"}
              title={tab === "PENDING" ? "Nothing waiting for review" : "No approval records here"}
              description={
                tab === "PENDING"
                  ? "When a maker submits a payroll run or invoice, it lands here for a second person to approve or reject."
                  : "Try the Pending tab or All to see the approval history."
              }
              action={
                tab !== "PENDING" ? (
                  <Button variant="secondary" size="sm" onClick={() => setTab("PENDING")}>
                    Show pending
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="approval-list">
              {filtered.map((approval) => {
                const isRun = approval.entityType === "PAYROLL_RUN";
                const label = approval.entity?.label ?? (isRun ? "Payroll run" : "Invoice");
                const ownRequest = approval.entity?.createdBy === user?.id;
                const path = entityPath(approval);
                return (
                  <li key={approval.id} className="approval-row">
                    <span className={`approval-icon approval-icon--${isRun ? "navy" : "mint"}`}>
                      <Icon name={isRun ? "clipboard" : "receipt"} size={18} />
                    </span>
                    <div className="approval-row__main">
                      <div className="approval-row__title">
                        <strong>{label}</strong>
                        <span className="approval-row__type">{isRun ? "Payroll run" : "Invoice"}</span>
                        {ownRequest && <span className="you-tag">Created by you</span>}
                      </div>
                      <p className="approval-row__meta">
                        Requested {timeAgo(approval.createdAt)}
                        {approval.entity?.onchainId && (
                          <>
                            {" "}
                            · <span className="mono">{shortAddress(approval.entity.onchainId, 10, 6)}</span>
                          </>
                        )}
                        {approval.entity?.status && (
                          <>
                            {" "}
                            · current status <StatusPill status={approval.entity.status} />
                          </>
                        )}
                      </p>
                      {approval.status !== "PENDING" && (
                        <p className="approval-row__note">
                          <Icon name={approval.status === "APPROVED" ? "checkCircle" : "ban"} size={14} />
                          {approval.status === "APPROVED" ? "Approved" : "Rejected"}{" "}
                          {approval.decidedAt ? timeAgo(approval.decidedAt) : ""}
                          {approval.note ? (
                            <>
                              {" "}
                              — <em>“{approval.note}”</em>
                            </>
                          ) : null}
                        </p>
                      )}
                      {approval.status === "PENDING" && !ownRequest && !canDecideRole && (
                        <p className="approval-row__hint">
                          <Icon name="clock" size={14} /> Waiting for an OWNER or APPROVER to review. Ops admins can
                          track requests but cannot decide them.
                        </p>
                      )}
                      {approval.status === "PENDING" && ownRequest && (
                        <p className="approval-row__hint">
                          <Icon name="clock" size={14} /> You created this request — another OWNER or APPROVER must
                          approve or reject it.
                        </p>
                      )}
                    </div>
                    <div className="approval-row__side">
                      <div className="approval-row__status">
                        <StatusPill status={approval.status} dot />
                      </div>
                      <div className="approval-row__actions">
                        {path && (
                          <Button variant="ghost" size="sm" icon="arrowUpRight" onClick={() => navigate(path)}>
                            View
                          </Button>
                        )}
                        {approval.status === "PENDING" && canDecideRole && !ownRequest && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              icon="ban"
                              onClick={() => setPendingDecision({ approval, decision: "REJECT" })}
                            >
                              Reject
                            </Button>
                            <Button
                              variant="primary"
                              size="sm"
                              icon="check"
                              onClick={() => setPendingDecision({ approval, decision: "APPROVE" })}
                            >
                              Approve
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {pendingDecision && (
        <DecisionModal
          approval={pendingDecision.approval}
          decision={pendingDecision.decision}
          onClose={() => setPendingDecision(null)}
          onDone={(result) => {
            const isRun = result.entityType === "PAYROLL_RUN";
            const approve = pendingDecision.decision === "APPROVE";
            setPendingDecision(null);
            toast.success(
              approve
                ? isRun
                  ? "Payroll run approved — it now awaits the 1-bit budget check."
                  : "Invoice approved — a maker can now pay it."
                : `${isRun ? "Payroll run" : "Invoice"} rejected and returned to DRAFT.`,
            );
            state.reload();
          }}
        />
      )}
    </>
  );
}
