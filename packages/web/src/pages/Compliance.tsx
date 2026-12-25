import { useMemo, useState, type FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import {
  disclosureStatus,
  formatDate,
  formatDateTime,
  isAddress,
  shortAddress,
} from "../lib/format";
import { navigate, useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Auditor, AuditorGrant, Disclosure, Invoice, PayrollRun } from "../lib/types";
import { Icon } from "../components/Icon";
import { ConfirmModal, Modal, useToast } from "../components/Modal";
import {
  AlertBanner,
  Button,
  EmptyState,
  ErrorBlock,
  FormField,
  Input,
  LoadingBlock,
  PageHeader,
  SectionHeader,
  StatusPill,
  TxLink,
} from "../components/ui";

interface ComplianceData {
  auditors: Auditor[];
  grants: AuditorGrant[];
  disclosures: Disclosure[];
  runs: PayrollRun[];
  invoices: Invoice[];
}

const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

function AddAuditorModal({
  orgId,
  onClose,
  onDone,
}: {
  orgId: string;
  onClose: () => void;
  onDone: (auditor: Auditor) => void;
}) {
  const [auditorWallet, setAuditorWallet] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [firm, setFirm] = useState("");
  const [txHashSet, setTxHashSet] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!isAddress(auditorWallet)) errors.wallet = "Enter a valid 0x wallet address.";
    if (txHashSet.trim() && !BYTES32_RE.test(txHashSet.trim())) errors.tx = "Must be a 0x-prefixed 32-byte transaction hash.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.compliance.addAuditor(orgId, {
        auditorWallet: auditorWallet.trim().toLowerCase(),
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        ...(firm.trim() ? { firm: firm.trim() } : {}),
        ...(txHashSet.trim() ? { txHashSet: txHashSet.trim() } : {}),
      });
      onDone(result.auditor);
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
      icon="shieldCheck"
      title="Approve an auditor"
      subtitle="Mirrors VeyroComplianceACL.setAuditor. An approved auditor can discover this workspace, but only sees runs and invoices you explicitly grant them — plus any disclosure shared directly with their wallet."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="add-auditor-form" loading={busy} icon="shieldCheck">
            Approve auditor
          </Button>
        </>
      }
    >
      <form id="add-auditor-form" className="form-stack" onSubmit={submit} noValidate>
        <FormField
          label="Auditor wallet address"
          htmlFor="aa-wallet"
          required
          error={fieldErrors.wallet}
          hint="The auditor signs in with this wallet. They don't get a member seat or member role."
        >
          <Input
            id="aa-wallet"
            className="mono input--mono"
            value={auditorWallet}
            onChange={(event) => setAuditorWallet(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            invalid={Boolean(fieldErrors.wallet)}
            data-autofocus
          />
        </FormField>
        <div className="form-grid form-grid--2">
          <FormField label="Display name" htmlFor="aa-name" hint="Optional">
            <Input id="aa-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="e.g. Chidi Okeke" maxLength={120} />
          </FormField>
          <FormField label="Firm" htmlFor="aa-firm" hint="Optional">
            <Input id="aa-firm" value={firm} onChange={(event) => setFirm(event.target.value)} placeholder="e.g. AuditCo" maxLength={120} />
          </FormField>
        </div>
        <FormField
          label="Approval transaction hash"
          htmlFor="aa-tx"
          error={fieldErrors.tx}
          hint="Optional. Paste the setAuditor transaction hash so the approval is easy to verify on BscScan."
        >
          <Input
            id="aa-tx"
            className="mono input--mono"
            value={txHashSet}
            onChange={(event) => setTxHashSet(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            invalid={Boolean(fieldErrors.tx)}
          />
        </FormField>
        {error && <AlertBanner tone="red">{error}</AlertBanner>}
      </form>
    </Modal>
  );
}

export function Compliance() {
  useDocumentTitle("Compliance & access");
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const role = currentOrg!.role;
  const isOwner = role === "OWNER";
  const toast = useToast();

  const [addOpen, setAddOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<Auditor | null>(null);
  const [revokeDisclosureTarget, setRevokeDisclosureTarget] = useState<Disclosure | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const state = useLoad<ComplianceData>(async () => {
    const [auditors, grants, disclosures, runs, invoices] = await Promise.all([
      api.compliance.listAuditors(orgId),
      api.compliance.listGrants(orgId),
      api.compliance.listDisclosures(orgId, { limit: 100 }),
      api.payroll.list(orgId, { limit: 100 }),
      api.invoices.list(orgId, { limit: 100 }),
    ]);
    return {
      auditors: auditors.auditors,
      grants: grants.grants,
      disclosures: disclosures.items,
      runs: runs.items,
      invoices: invoices.items,
    };
  }, [orgId]);

  const data = state.data;
  const runLabel = useMemo(() => new Map((data?.runs ?? []).map((run) => [run.id, run.label])), [data]);
  const invoiceLabel = useMemo(() => new Map((data?.invoices ?? []).map((invoice) => [invoice.id, invoice.invoiceNumber])), [data]);
  const auditorName = useMemo(
    () => new Map((data?.auditors ?? []).map((auditor) => [auditor.auditorWallet.toLowerCase(), auditor.displayName ?? auditor.firm ?? shortAddress(auditor.auditorWallet, 6, 4)])),
    [data],
  );

  const myWallet = (user?.walletAddress ?? "").toLowerCase();

  const toggleApproval = async (auditor: Auditor, approved: boolean) => {
    setBusyKey(`auditor-${auditor.auditorWallet}`);
    try {
      await api.compliance.updateAuditor(orgId, auditor.auditorWallet, { approved });
      toast.success(approved ? "Auditor approved again — they can see the workspace and their existing grants." : "Auditor approval revoked. All their access is removed immediately.");
      setRevokeTarget(null);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const revokeDisclosure = async () => {
    if (!revokeDisclosureTarget) return;
    setBusyKey("revoke-disclosure");
    try {
      await api.compliance.revokeDisclosure(orgId, revokeDisclosureTarget.id);
      toast.success("Disclosure revoked.");
      setRevokeDisclosureTarget(null);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const grantRecord = (grant: AuditorGrant) => {
    if (grant.entityType === "PAYROLL_RUN") return { label: runLabel.get(grant.entityId) ?? "Payroll run", to: `/payroll/${grant.entityId}`, kind: "Payroll run" };
    return { label: invoiceLabel.get(grant.entityId) ?? "Invoice", to: `/invoices/${grant.entityId}`, kind: "Invoice" };
  };

  const disclosureRecord = (disclosure: Disclosure): { label: string; to: string | null } => {
    if (disclosure.entityType === "INVOICE") {
      return { label: invoiceLabel.get(disclosure.entityId) ?? `Invoice ${shortAddress(disclosure.entityId, 6, 4)}`, to: `/invoices/${disclosure.entityId}` };
    }
    return { label: `Payslip ${shortAddress(disclosure.entityId, 6, 4)}`, to: null };
  };

  return (
    <>
      <PageHeader
        eyebrow="Controls"
        title="Compliance & access"
        subtitle="Approved auditors, record-level grants and time-boxed disclosures — each one explicit, revocable and written to the audit log."
        actions={
          <>
            <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
              Refresh
            </Button>
            {isOwner && (
              <Button variant="primary" icon="shieldCheck" onClick={() => setAddOpen(true)}>
                Approve auditor
              </Button>
            )}
          </>
        }
      />

      <div className="info-strip">
        <Icon name="shieldCheck" size={16} />
        <p>
          <strong>Nothing is visible by default.</strong> Approving an auditor only lets their wallet discover this
          workspace. They can read a payroll run or invoice only after it is granted to them, and disclosures shared
          with their wallet expire automatically.
        </p>
      </div>

      {state.loading && !data ? (
        <LoadingBlock label="Loading compliance records…" />
      ) : state.error && !data ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : data ? (
        <>
          {/* ------------------------------------------------------------- Auditors */}
          <section className="panel panel--flush">
            <div className="panel__pad">
              <SectionHeader
                title={`Approved auditors (${data.auditors.filter((auditor) => auditor.approved).length})`}
                subtitle="External assurance wallets. Approval is separate from workspace membership."
                action={
                  isOwner ? (
                    <Button variant="secondary" size="sm" icon="plus" onClick={() => setAddOpen(true)}>
                      Approve auditor
                    </Button>
                  ) : (
                    <span className="muted">Only an owner can approve auditors</span>
                  )
                }
              />
            </div>
            {data.auditors.length === 0 ? (
              <EmptyState
                icon="shieldCheck"
                title="No auditors approved yet"
                description="Approve an auditor's wallet when an external firm or tax authority needs assurance. They'll only see what you grant."
                action={
                  isOwner ? (
                    <Button variant="secondary" size="sm" icon="shieldCheck" onClick={() => setAddOpen(true)}>
                      Approve auditor
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Auditor</th>
                      <th>Wallet</th>
                      <th>Approval</th>
                      <th>On-chain set tx</th>
                      <th>Added</th>
                      {isOwner && <th aria-label="Actions" />}
                    </tr>
                  </thead>
                  <tbody>
                    {data.auditors.map((auditor) => {
                      const busy = busyKey === `auditor-${auditor.auditorWallet}`;
                      return (
                        <tr key={auditor.auditorWallet} className={!auditor.approved ? "is-dimmed" : ""}>
                          <td>
                            <div className="person-cell">
                              <span className="avatar avatar--amber">
                                {(auditor.displayName ?? auditor.firm ?? auditor.auditorWallet.slice(2, 4)).slice(0, 2).toUpperCase()}
                              </span>
                              <div>
                                <div className="cell-strong">{auditor.displayName ?? "External auditor"}</div>
                                <div className="cell-sub">{auditor.firm ?? "Independent assurance"}</div>
                              </div>
                            </div>
                          </td>
                          <td className="mono cell-muted" title={auditor.auditorWallet}>
                            {shortAddress(auditor.auditorWallet, 8, 6)}
                          </td>
                          <td>
                            <StatusPill status={auditor.approved ? "APPROVED" : "REVOKED"} label={auditor.approved ? "Approved" : "Revoked"} dot />
                          </td>
                          <td>
                            <TxLink hash={auditor.txHashSet} />
                          </td>
                          <td className="cell-muted nowrap">{formatDate(auditor.createdAt)}</td>
                          {isOwner && (
                            <td className="cell-action">
                              {auditor.approved ? (
                                <Button variant="ghost" size="sm" icon="ban" disabled={busy} onClick={() => setRevokeTarget(auditor)}>
                                  Revoke
                                </Button>
                              ) : (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon="check"
                                  loading={busy}
                                  onClick={() => void toggleApproval(auditor, true)}
                                >
                                  Approve
                                </Button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* -------------------------------------------------------- Access grants */}
          <section className="panel panel--flush">
            <div className="panel__pad">
              <SectionHeader
                title={`Record access grants (${data.grants.length})`}
                subtitle="Each grant lets one approved auditor read one payroll run or one invoice. Grants are created from the record itself."
                action={
                  <a className="text-link" href="#/payroll">
                    Open payroll runs <Icon name="arrowRight" size={13} />
                  </a>
                }
              />
            </div>
            {data.grants.length === 0 ? (
              <div className="panel__pad panel__pad--empty">
                <div className="mini-empty">
                  <Icon name="key" size={18} />
                  <p>
                    No record grants yet. Open a payroll run or invoice and choose <strong>Grant access</strong> to let an
                    approved auditor read that record.
                  </p>
                </div>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Record</th>
                      <th>Auditor</th>
                      <th>On-chain grant tx</th>
                      <th>Granted</th>
                      <th aria-label="Open record" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.grants.map((grant) => {
                      const record = grantRecord(grant);
                      return (
                        <tr key={grant.id} className="is-clickable" onClick={() => navigate(record.to)}>
                          <td>
                            <div className="cell-strong">{record.label}</div>
                            <div className="cell-sub">{record.kind}</div>
                          </td>
                          <td>
                            <div className="cell-strong">{auditorName.get(grant.auditorWallet.toLowerCase()) ?? "Approved auditor"}</div>
                            <div className="cell-sub mono">{shortAddress(grant.auditorWallet, 8, 6)}</div>
                          </td>
                          <td>
                            <TxLink hash={grant.txHash} />
                          </td>
                          <td className="cell-muted nowrap">{formatDate(grant.createdAt)}</td>
                          <td className="cell-action">
                            <Icon name="chevronRight" size={16} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* ----------------------------------------------------------- Disclosures */}
          <section className="panel panel--flush">
            <div className="panel__pad">
              <SectionHeader
                title={`Selective disclosures (${data.disclosures.filter((item) => disclosureStatus(item).active).length} active)`}
                subtitle="Time-boxed access granted by employees for their payslips and by vendors for paid invoices. The grantor — and only the grantor — can revoke."
              />
            </div>
            {data.disclosures.length === 0 ? (
              <div className="panel__pad panel__pad--empty">
                <div className="mini-empty">
                  <Icon name="eye" size={18} />
                  <p>
                    No disclosures have been granted yet. Employees and vendors can share a single executed payslip or
                    paid invoice with a wallet they choose, for up to 365 days.
                  </p>
                </div>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Record</th>
                      <th>Grantor → viewer</th>
                      <th>Label</th>
                      <th>Expires</th>
                      <th>Status</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.disclosures.map((disclosure) => {
                      const record = disclosureRecord(disclosure);
                      const discState = disclosureStatus(disclosure);
                      const mine = disclosure.grantorWallet.toLowerCase() === myWallet;
                      return (
                        <tr key={disclosure.id}>
                          <td>
                            <div className="cell-strong">
                              {record.to ? (
                                <a className="row-link" href={`#${record.to}`}>
                                  {record.label}
                                </a>
                              ) : (
                                record.label
                              )}
                            </div>
                            <div className="cell-sub">{disclosure.entityType === "PAYSLIP" ? "Payslip disclosure" : "Invoice disclosure"}</div>
                          </td>
                          <td>
                            <div className="mono cell-strong" title={disclosure.grantorWallet}>
                              {shortAddress(disclosure.grantorWallet, 6, 4)}
                            </div>
                            <div className="cell-sub mono" title={disclosure.viewerWallet}>
                              → {shortAddress(disclosure.viewerWallet, 6, 4)}
                            </div>
                          </td>
                          <td>{disclosure.label ?? <span className="muted">—</span>}</td>
                          <td className="cell-muted nowrap">{formatDateTime(disclosure.expiresAt)}</td>
                          <td>
                            <span className={`pill pill--${discState.tone} ${discState.active ? "pill--dot" : ""}`}>{discState.label}</span>
                          </td>
                          <td className="cell-action">
                            {mine && discState.active ? (
                              <Button variant="ghost" size="sm" icon="ban" onClick={() => setRevokeDisclosureTarget(disclosure)}>
                                Revoke
                              </Button>
                            ) : (
                              <span className="cell-muted nowrap">{discState.active ? "Grantor revokes" : formatDate(disclosure.revokedAt ?? disclosure.expiresAt)}</span>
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

          <div className="compliance-note">
            <Icon name="fileText" size={16} />
            <p>
              Every approval, grant and revocation is written to the{" "}
              <a className="text-link" href="#/audit">
                audit log
              </a>{" "}
              with wallet addresses and transaction hashes only — never amounts, and never decrypted values.
            </p>
          </div>
        </>
      ) : null}

      {addOpen && (
        <AddAuditorModal
          orgId={orgId}
          onClose={() => setAddOpen(false)}
          onDone={(auditor) => {
            setAddOpen(false);
            toast.success(
              auditor.displayName
                ? `${auditor.displayName} approved as an auditor. They'll see this workspace when they sign in with ${shortAddress(auditor.auditorWallet)}.`
                : `Auditor approved. They'll see this workspace when they sign in with ${shortAddress(auditor.auditorWallet)}.`,
            );
            state.reload();
          }}
        />
      )}

      <ConfirmModal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => {
          if (revokeTarget) void toggleApproval(revokeTarget, false);
        }}
        loading={busyKey !== null && busyKey.startsWith("auditor-")}
        tone="danger"
        icon="ban"
        title="Revoke this auditor?"
        confirmLabel="Revoke approval"
        description={
          <p>
            <span className="mono">{revokeTarget?.auditorWallet}</span> will immediately lose access to this workspace,
            every record granted to them and the auditor console. You can approve them again later.
          </p>
        }
      />

      <ConfirmModal
        open={revokeDisclosureTarget !== null}
        onClose={() => setRevokeDisclosureTarget(null)}
        onConfirm={() => void revokeDisclosure()}
        loading={busyKey === "revoke-disclosure"}
        tone="danger"
        icon="ban"
        title="Revoke this disclosure?"
        confirmLabel="Revoke access"
        description={
          <p>
            <span className="mono">{shortAddress(revokeDisclosureTarget?.viewerWallet, 8, 6)}</span> will immediately
            lose the ability to decrypt this record. The revocation is written to the audit log.
          </p>
        }
      />
    </>
  );
}
