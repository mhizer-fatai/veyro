import { useState } from "react";
import { api } from "../lib/api";
import { formatBps, formatDate, shortAddress, timeAgo } from "../lib/format";
import { navigate, useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { VendorInvoice } from "../lib/types";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Modal";
import { DisclosureModal } from "../components/dialogs";
import { MyDisclosures } from "../components/MyDisclosures";
import { Button, EmptyState, EncryptedValue, ErrorBlock, LoadingBlock, PageHeader, StatusPill, Tabs } from "../components/ui";

function statusNote(invoice: VendorInvoice): string {
  switch (invoice.status) {
    case "DRAFT":
      return `Draft — ${invoice.orgName} has not submitted this invoice for approval yet.`;
    case "PENDING_APPROVAL":
      return `Awaiting approval from ${invoice.orgName}.`;
    case "APPROVED":
      return `Approved — awaiting payment from ${invoice.orgName}. No action is needed from you.`;
    case "PAID":
      return `Paid ${invoice.paidAt ? timeAgo(invoice.paidAt) : ""}. You can now share this invoice selectively with any wallet.`;
    case "CANCELLED":
      return `Cancelled by ${invoice.orgName}. No payment will be made.`;
    default:
      return "";
  }
}

export function VendorPortal({ tab }: { tab: "invoices" | "disclosures" }) {
  useDocumentTitle(tab === "invoices" ? "My invoices" : "My disclosures");
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const toast = useToast();
  const [shareTarget, setShareTarget] = useState<VendorInvoice | null>(null);

  const state = useLoad<VendorInvoice[]>(async () => {
    const response = await api.invoices.listMyInvoices();
    return response.items;
  }, [orgId, user?.walletAddress]);

  const invoices = state.data ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Vendor portal"
        title={tab === "invoices" ? "My invoices" : "My disclosures"}
        subtitle={
          tab === "invoices"
            ? "Only invoices addressed to your vendor wallet appear here. Amounts stay encrypted while status and due dates stay visible."
            : "Invoices you have shared with others, and records shared with your wallet."
        }
      />

      <div className="portal-tabs">
        <Tabs
          tabs={[
            { id: "invoices", label: "Invoices", count: invoices.length },
            { id: "disclosures", label: "Disclosures" },
          ]}
          active={tab}
          onChange={(id) => navigate(id === "invoices" ? "/my-invoices" : "/me/disclosures")}
        />
      </div>

      {tab === "disclosures" ? (
        <MyDisclosures />
      ) : state.loading && !state.data ? (
        <LoadingBlock label="Loading your invoices…" />
      ) : state.error && !state.data ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : invoices.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon="receipt"
            title="No invoices yet"
            description="When a business you work with records an invoice against your vendor wallet, it appears here with its encrypted amounts and status. You never see the rest of their workspace."
            action={
              <span className="soft-count">
                Your wallet <span className="mono">{shortAddress(user?.walletAddress, 8, 6)}</span>
              </span>
            }
          />
        </div>
      ) : (
        <div className="payslip-list">
          {invoices.map((invoice) => {
            const paid = invoice.status === "PAID";
            const cancelled = invoice.status === "CANCELLED";
            const canShare = paid;
            return (
              <article key={invoice.id} className={`payslip-card ${cancelled ? "is-cancelled" : ""}`}>
                <div className="payslip-card__head">
                  <div className="payslip-card__who">
                    <span className="avatar avatar--mint">{invoice.orgName.slice(0, 2).toUpperCase()}</span>
                    <div>
                      <div className="payslip-card__title">
                        <h2>{invoice.invoiceNumber}</h2>
                        <StatusPill status={invoice.status} dot />
                      </div>
                      <p>
                        {invoice.orgName} · due {formatDate(invoice.dueDate)}
                        {invoice.poNumber ? ` · PO ${invoice.poNumber}` : ""} · WHT {formatBps(invoice.whtBps)}
                      </p>
                    </div>
                  </div>
                  <div className="payslip-card__actions">
                    {canShare ? (
                      <Button variant="secondary" size="sm" icon="eye" onClick={() => setShareTarget(invoice)}>
                        Grant disclosure
                      </Button>
                    ) : (
                      <span className="pill pill--neutral">{paid ? "Paid" : cancelled ? "Cancelled" : "Not yet payable"}</span>
                    )}
                  </div>
                </div>

                <div className="handle-grid handle-grid--3 payslip-card__handles">
                  <div className="handle-cell">
                    <span>Invoice amount (encrypted)</span>
                    <EncryptedValue value={invoice.amountHandle} />
                  </div>
                  <div className="handle-cell">
                    <span>Withholding tax · {formatBps(invoice.whtBps)} (encrypted)</span>
                    <EncryptedValue value={invoice.whtHandle} />
                  </div>
                  <div className="handle-cell">
                    <span>Net payable (encrypted)</span>
                    <EncryptedValue value={invoice.netHandle} />
                  </div>
                </div>

                <div className="payslip-card__foot">
                  <span>
                    <Icon name={paid ? "checkCircle" : cancelled ? "ban" : "clock"} size={14} />
                    {statusNote(invoice)}
                  </span>
                  <span className="payslip-card__run mono" title={invoice.onchainInvoiceId}>
                    Invoice {shortAddress(invoice.onchainInvoiceId, 10, 6)}
                  </span>
                </div>
              </article>
            );
          })}
          <p className="portal-foot-note">
            <Icon name="info" size={14} /> Paid invoice? Choose <strong>Grant disclosure</strong> to let one wallet
            decrypt this single invoice for a limited time. You can revoke it under{" "}
            <a className="text-link" href="#/me/disclosures">
              My disclosures
            </a>
            .
          </p>
        </div>
      )}

      {shareTarget && (
        <DisclosureModal
          open
          onClose={() => setShareTarget(null)}
          kind="invoice"
          subject={`invoice ${shareTarget.invoiceNumber} from ${shareTarget.orgName}${
            shareTarget.paidAt ? `, paid ${formatDate(shareTarget.paidAt)}` : ""
          }`}
          onSubmit={async (payload) => {
            await api.invoices.createDisclosure(shareTarget.orgId, shareTarget.id, payload);
            toast.success(`Invoice ${shareTarget.invoiceNumber} shared with ${shortAddress(payload.viewerWallet)} until ${formatDate(payload.expiresAt)}.`);
            state.reload();
          }}
        />
      )}
    </>
  );
}
