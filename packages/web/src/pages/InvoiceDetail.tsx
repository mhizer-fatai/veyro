import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import {
  disclosureStatus,
  formatBps,
  formatDate,
  formatDateTime,
  shortAddress,
  timeAgo,
} from "../lib/format";
import { navigate, useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Auditor, AuditorGrant, Disclosure, InvoiceDetail, Vendor } from "../lib/types";
import { Icon } from "../components/Icon";
import { ConfirmModal, useToast } from "../components/Modal";
import { AuditorGrantModal, DisclosureModal, LifecycleModal } from "../components/dialogs";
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
  invoice: InvoiceDetail;
  vendors: Vendor[];
  auditors: Auditor[];
  grants: AuditorGrant[];
  disclosures: Disclosure[];
}

const MAKER_ROLES = new Set(["OWNER", "OPS_ADMIN"]);
const CANCELLABLE = ["DRAFT", "PENDING_APPROVAL", "APPROVED"];

export function InvoiceDetail({ invoiceId }: { invoiceId: string }) {
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const role = currentOrg!.role;
  const toast = useToast();

  const state = useLoad<DetailData>(async () => {
    const [invoice, vendors, auditors, grants, disclosures] = await Promise.all([
      api.invoices.get(orgId, invoiceId),
      api.vendors.list(orgId, { limit: 100 }),
      api.compliance.listAuditors(orgId),
      api.compliance.listGrants(orgId, { entityType: "INVOICE", entityId: invoiceId }),
      api.invoices.listDisclosures(orgId, invoiceId),
    ]);
    return {
      invoice: invoice.invoice,
      vendors: vendors.items,
      auditors: auditors.auditors,
      grants: grants.grants,
      disclosures: disclosures.items,
    };
  }, [orgId, invoiceId]);

  useDocumentTitle(state.data ? `Invoice · ${state.data.invoice.invoiceNumber}` : "Invoice");

  const [busy, setBusy] = useState<string | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [grantOpen, setGrantOpen] = useState(false);
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<Disclosure | null>(null);

  if (state.loading && !state.data) {
    return (
      <>
        <div className="detail-top">
          <a className="back-link" href="#/invoices">
            <Icon name="chevronLeft" size={15} /> Invoices
          </a>
        </div>
        <LoadingBlock label="Loading invoice…" />
      </>
    );
  }

  if (state.error && !state.data) {
    return (
      <>
        <div className="detail-top">
          <a className="back-link" href="#/invoices">
            <Icon name="chevronLeft" size={15} /> Invoices
          </a>
        </div>
        <ErrorBlock message={state.error} onRetry={state.reload} />
      </>
    );
  }

  if (!state.data) return null;

  const { invoice, vendors, auditors, grants, disclosures } = state.data;
  const userId = user?.id ?? "";
  const myWallet = (user?.walletAddress ?? "").toLowerCase();
  const vendor = vendors.find((item) => item.id === invoice.vendorId) ?? null;

  const isOwner = role === "OWNER";
  const isApprover = role === "APPROVER";
  const isMakerRole = MAKER_ROLES.has(role);
  const isOperator = isMakerRole || isApprover;
  const createdByMe = invoice.createdBy === userId;
  const canManage = isOwner || (role === "OPS_ADMIN" && createdByMe);
  const canDecide = (isOwner || isApprover) && !createdByMe && invoice.status === "PENDING_APPROVAL";
  const canSubmit = canManage && invoice.status === "DRAFT";
  const canPay = isMakerRole && invoice.status === "APPROVED";
  const canCancel = canManage && CANCELLABLE.includes(invoice.status);
  const isVendorWallet = Boolean(vendor && vendor.walletAddress.toLowerCase() === myWallet);
  const canDisclose = invoice.status === "PAID" && isVendorWallet;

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

  const cancelInvoice = async () => {
    setBusy("cancel");
    try {
      await api.invoices.cancel(orgId, invoice.id);
      toast.success("Invoice cancelled. Any pending approval was closed.");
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
      toast.success("Disclosure revoked.");
      setRevokeTarget(null);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const activeDisclosures = disclosures.filter((disclosure) => disclosure.revokedAt === null).length;
  const attachment = invoice.attachment ?? null;
  const attachmentKb = attachment?.ciphertextBase64
    ? Math.max(0.1, Math.round(((attachment.ciphertextBase64.length * 3) / 4 / 1024) * 10) / 10)
    : null;

  const trail: Array<{ label: string; hash: string | null; icon: "link" | "send" | "ban" }> = [
    { label: "Invoice recorded", hash: invoice.txHashCreated, icon: "link" },
    { label: "Payment executed", hash: invoice.txHashPaid, icon: "send" },
    { label: "Invoice cancelled", hash: invoice.txHashCancelled, icon: "ban" },
  ];

  return (
    <>
      <div className="detail-top">
        <a className="back-link" href="#/invoices">
          <Icon name="chevronLeft" size={15} /> Invoices
        </a>
      </div>

      <PageHeader
        eyebrow="Invoice"
        title={
          <span className="title-with-pill">
            {invoice.invoiceNumber} <StatusPill status={invoice.status} dot />
          </span>
        }
        subtitle={
          <>
            {vendor?.legalName ?? "Vendor"} · due {formatDate(invoice.dueDate)} · created {timeAgo(invoice.createdAt)} by{" "}
            {createdByMe ? "you" : `user ${invoice.createdBy?.slice(0, 8) ?? "—"}`}
          </>
        }
        actions={
          <>
            {canDecide && (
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
                  void runAction("submit", () => api.invoices.submit(orgId, invoice.id), "Submitted for approval — an approver must now review it.")
                }
              >
                Submit for approval
              </Button>
            )}
            {canPay && (
              <Button variant="primary" icon="send" onClick={() => setPayOpen(true)}>
                Record payment
              </Button>
            )}
            {canDisclose && (
              <Button variant="secondary" icon="eye" onClick={() => setDisclosureOpen(true)}>
                Grant disclosure
              </Button>
            )}
            {canCancel && (
              <Button variant="ghost" icon="ban" onClick={() => setCancelOpen(true)} disabled={busy !== null}>
                Cancel invoice
              </Button>
            )}
          </>
        }
      />

      {invoice.status === "PENDING_APPROVAL" && (
        <AlertBanner tone="amber" icon="clock">
          <div>
            <strong>Waiting for a second pair of eyes.</strong>
            <p>
              An OWNER or APPROVER who is not the maker must approve or reject this invoice.
              {createdByMe && " You created it, so another approver must decide."}
            </p>
          </div>
        </AlertBanner>
      )}

      {invoice.status === "APPROVED" && (
        <AlertBanner tone="emerald" icon="checkCircle">
          <div>
            <strong>Approved{invoice.approvedBy === userId ? " by you" : ""} and ready to pay.</strong>
            <p>
              {canPay
                ? "Send the payment from the invoice contract, then record the transaction hash here so the ledger reflects it."
                : "A maker (OWNER or OPS admin) records the payment transaction, then the vendor can disclose the invoice."}
            </p>
          </div>
        </AlertBanner>
      )}

      {invoice.status === "PAID" && (
        <AlertBanner tone="emerald" icon="checkCircle">
          <div>
            <strong>Paid {invoice.paidAt ? timeAgo(invoice.paidAt) : ""}.</strong>
            <p>
              {isVendorWallet
                ? "You are the vendor on this invoice — you can share it selectively with any wallet."
                : "The vendor can now selectively disclose this invoice from their portal."}
            </p>
          </div>
        </AlertBanner>
      )}

      {invoice.status === "CANCELLED" && (
        <AlertBanner tone="amber" icon="ban">
          <div>
            <strong>This invoice was cancelled.</strong>
            <p>No payment was recorded. Any pending approval was closed automatically.</p>
          </div>
        </AlertBanner>
      )}

      <div className="detail-grid">
        <div className="detail-main">
          {/* ---------------------------------------------------- Encrypted amounts */}
          <section className="panel">
            <SectionHeader
              title="Encrypted amounts"
              subtitle="The invoice amount, withholding tax and net payable are FHE ciphertext handles."
            />
            {[invoice.amountHandle, invoice.whtHandle, invoice.netHandle].every((handle) => !handle) ? (
              <div className="mini-empty">
                <Icon name="lock" size={18} />
                <p>No encrypted handles have been recorded for this invoice yet.</p>
              </div>
            ) : (
              <div className="handle-grid handle-grid--3">
                <div className="handle-cell">
                  <span>Invoice amount</span>
                  <EncryptedValue value={invoice.amountHandle} />
                </div>
                <div className="handle-cell">
                  <span>Withholding tax ({formatBps(invoice.whtBps)})</span>
                  <EncryptedValue value={invoice.whtHandle} />
                </div>
                <div className="handle-cell">
                  <span>Net payable</span>
                  <EncryptedValue value={invoice.netHandle} />
                </div>
              </div>
            )}
          </section>

          {/* ------------------------------------------------ Auditor access grants */}
          <section className="panel">
            <SectionHeader
              title={`Auditor access (${grants.length})`}
              subtitle="Lets an approved auditor read this invoice — and nothing else."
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
                  No auditor has access to this invoice yet. Grant it to an approved auditor if it needs external
                  review.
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

          {/* -------------------------------------------------- Selective disclosures */}
          <section className="panel">
            <SectionHeader
              title={`Selective disclosures (${activeDisclosures})`}
              subtitle="Only the vendor wallet can share a paid invoice, for up to 365 days. Only the grantor can revoke it."
              action={
                canDisclose ? (
                  <Button variant="secondary" size="sm" icon="eye" onClick={() => setDisclosureOpen(true)}>
                    Share invoice
                  </Button>
                ) : undefined
              }
            />
            {disclosures.length === 0 ? (
              <div className="mini-empty">
                <Icon name="eye" size={18} />
                <p>
                  {invoice.status === "PAID"
                    ? "No disclosures yet. The vendor can share this invoice with a chosen wallet from their portal."
                    : "Disclosures open once the invoice is PAID. Only the vendor can grant them."}
                </p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Viewer wallet</th>
                      <th>Label</th>
                      <th>Expires</th>
                      <th>Status</th>
                      <th>Grant tx</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {disclosures.map((disclosure) => {
                      const discState = disclosureStatus(disclosure);
                      const mine = disclosure.grantorWallet.toLowerCase() === myWallet;
                      return (
                        <tr key={disclosure.id}>
                          <td className="mono cell-strong" title={disclosure.viewerWallet}>
                            {shortAddress(disclosure.viewerWallet, 8, 6)}
                          </td>
                          <td>{disclosure.label ?? <span className="muted">—</span>}</td>
                          <td className="cell-muted nowrap">{formatDateTime(disclosure.expiresAt)}</td>
                          <td>
                            <span className={`pill pill--${discState.tone} ${discState.active ? "pill--dot" : ""}`}>{discState.label}</span>
                          </td>
                          <td>
                            <TxLink hash={disclosure.txHashGranted} />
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

          {/* ------------------------------------------------------- Encrypted attachment */}
          {attachment && (
            <section className="panel">
              <SectionHeader
                title="Encrypted attachment"
                subtitle="Stored as an end-to-end encrypted blob. Veyro stores ciphertext and a fingerprint, never a key."
              />
              <div className="attachment-card">
                <span className="attachment-card__icon">
                  <Icon name="fileText" size={20} />
                </span>
                <div className="attachment-card__body">
                  <strong>Supporting document</strong>
                  <small>
                    {attachmentKb !== null ? `${attachmentKb} KB ciphertext` : "Encrypted blob"}
                    {attachment.ivBase64 ? " · unique IV" : ""}
                  </small>
                </div>
                <span className="pill pill--mint">
                  <Icon name="lock" size={12} /> Encrypted
                </span>
              </div>
              {attachment.sha256 && (
                <div className="attachment-hash">
                  <span>SHA-256 of plaintext</span>
                  <code className="mono break">{attachment.sha256}</code>
                  <CopyButton text={attachment.sha256} label="Copy attachment fingerprint" />
                </div>
              )}
            </section>
          )}
        </div>

        {/* ------------------------------------------------------------- Side rail */}
        <aside className="detail-side">
          <section className="panel">
            <SectionHeader title="Invoice details" />
            <dl className="facts">
              <div>
                <dt>Status</dt>
                <dd>
                  <StatusPill status={invoice.status} dot />
                </dd>
              </div>
              <div>
                <dt>Vendor</dt>
                <dd>
                  {vendor ? (
                    <>
                      <span>{vendor.legalName}</span>
                      <span className="fact-sub mono" title={vendor.walletAddress}>
                        {shortAddress(vendor.walletAddress, 8, 6)}
                      </span>
                    </>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>PO number</dt>
                <dd>{invoice.poNumber ?? <span className="muted">—</span>}</dd>
              </div>
              <div>
                <dt>Due date</dt>
                <dd>{formatDate(invoice.dueDate)}</dd>
              </div>
              <div>
                <dt>WHT rate</dt>
                <dd>{formatBps(invoice.whtBps)}</dd>
              </div>
              <div>
                <dt>On-chain invoice id</dt>
                <dd className="fact-mono">
                  <span className="mono break">{invoice.onchainInvoiceId}</span>
                  <CopyButton text={invoice.onchainInvoiceId} label="Copy on-chain invoice id" />
                </dd>
              </div>
              <div>
                <dt>Reference hash</dt>
                <dd className="fact-mono">
                  <span className="mono break">{invoice.referenceHash}</span>
                  <CopyButton text={invoice.referenceHash} label="Copy reference hash" />
                </dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{formatDateTime(invoice.createdAt)}</dd>
              </div>
              {invoice.paidAt && (
                <div>
                  <dt>Paid</dt>
                  <dd>{formatDateTime(invoice.paidAt)}</dd>
                </div>
              )}
              <div>
                <dt>Created by</dt>
                <dd>{createdByMe ? "You" : <span className="mono">{invoice.createdBy?.slice(0, 8) ?? "—"}</span>}</dd>
              </div>
              <div>
                <dt>Approved by</dt>
                <dd>
                  {invoice.approvedBy === null ? (
                    <span className="muted">Not yet approved</span>
                  ) : invoice.approvedBy === userId ? (
                    "You"
                  ) : (
                    <span className="mono">{invoice.approvedBy.slice(0, 8)}</span>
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
                <Icon name="eye" size={16} />
              </span>
              <div>
                <strong>Selective disclosure, time-boxed</strong>
                <p>
                  A disclosure lets one wallet decrypt one paid invoice for a chosen window of up to 365 days. The
                  vendor can revoke it at any time, and every grant or revocation is written to the audit log.
                </p>
              </div>
            </div>
          </section>
        </aside>
      </div>

      <LifecycleModal
        open={payOpen}
        onClose={() => setPayOpen(false)}
        mode="pay"
        onSubmit={async (payload) => {
          await api.invoices.pay(orgId, invoice.id, payload.txHash);
          toast.success("Payment recorded — the invoice is PAID and the vendor can disclose it.");
          state.reload();
        }}
      />

      <AuditorGrantModal
        open={grantOpen}
        onClose={() => setGrantOpen(false)}
        auditors={auditors}
        entityLabel={`invoice ${invoice.invoiceNumber}`}
        onSubmit={async (input) => {
          await api.invoices.grantAuditor(orgId, invoice.id, input);
          toast.success("Auditor access granted for this invoice.");
          state.reload();
        }}
      />

      <DisclosureModal
        open={disclosureOpen}
        onClose={() => setDisclosureOpen(false)}
        kind="invoice"
        subject={`invoice ${invoice.invoiceNumber}`}
        onSubmit={async (payload) => {
          await api.invoices.createDisclosure(orgId, invoice.id, payload);
          toast.success(`Invoice ${invoice.invoiceNumber} shared with ${shortAddress(payload.viewerWallet)}.`);
          state.reload();
        }}
      />

      <ConfirmModal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        onConfirm={() => void cancelInvoice()}
        loading={busy === "cancel"}
        tone="danger"
        icon="ban"
        title="Cancel this invoice?"
        confirmLabel="Cancel invoice"
        description={
          <>
            <p>
              <strong>{invoice.invoiceNumber}</strong> will be marked <strong>CANCELLED</strong> and any pending
              approval will be closed. This cannot be undone.
            </p>
            <p>No payment is recorded and no encrypted amounts are changed.</p>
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
            ability to decrypt this invoice. You can grant a new disclosure later if needed.
          </p>
        }
      />
    </>
  );
}
