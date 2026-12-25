import { useMemo, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { formatBps, formatDate } from "../lib/format";
import { navigate, useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Invoice, InvoiceStatus, Vendor } from "../lib/types";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Modal";
import { EncryptedDraftModal, LifecycleModal } from "../components/dialogs";
import {
  Button,
  EmptyState,
  EncryptedValue,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  Select,
  StatusPill,
  Tabs,
} from "../components/ui";

type TabId = "ALL" | InvoiceStatus;

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "DRAFT", label: "Draft" },
  { id: "PENDING_APPROVAL", label: "Pending approval" },
  { id: "APPROVED", label: "Approved" },
  { id: "PAID", label: "Paid" },
  { id: "CANCELLED", label: "Cancelled" },
];

export function InvoicesList() {
  useDocumentTitle("Invoices");
  const { currentOrg } = useSession();
  const orgId = currentOrg!.id;
  const role = currentOrg!.role;
  const canMake = role === "OWNER" || role === "OPS_ADMIN";
  const toast = useToast();

  const [tab, setTab] = useState<TabId>("ALL");
  const [vendorFilter, setVendorFilter] = useState("ALL");
  const [draftModal, setDraftModal] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchOpen, setBatchOpen] = useState(false);

  const state = useLoad<{ invoices: Invoice[]; vendors: Vendor[] }>(async () => {
    const [invoices, vendors] = await Promise.all([
      api.invoices.list(orgId, { limit: 100 }),
      api.vendors.list(orgId, { limit: 100 }),
    ]);
    return { invoices: invoices.items, vendors: vendors.items };
  }, [orgId]);

  const invoices = useMemo(() => state.data?.invoices ?? [], [state.data]);
  const vendors = state.data?.vendors ?? [];
  const vendorName = useMemo(
    () => new Map(vendors.map((vendor) => [vendor.id, vendor.legalName])),
    [vendors],
  );

  const counts = useMemo(() => {
    const map: Record<TabId, number> = {
      ALL: invoices.length,
      DRAFT: 0,
      PENDING_APPROVAL: 0,
      APPROVED: 0,
      PAID: 0,
      CANCELLED: 0,
    };
    for (const invoice of invoices) map[invoice.status] += 1;
    return map;
  }, [invoices]);

  const filtered = invoices.filter(
    (invoice) =>
      (tab === "ALL" || invoice.status === tab) &&
      (vendorFilter === "ALL" || invoice.vendorId === vendorFilter),
  );
  const selectable = new Set(invoices.filter((invoice) => invoice.status === "APPROVED").map((invoice) => invoice.id));
  const selectedIds = [...selected].filter((id) => selectable.has(id));
  const approvedCount = selectable.size;

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const batchPay = async (txHash: string) => {
    try {
      const result = await api.invoices.batchPay(orgId, selectedIds, txHash);
      toast.success(`${result.invoices.length} invoice${result.invoices.length === 1 ? "" : "s"} marked PAID.`);
      setSelected(new Set());
      setBatchOpen(false);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
      throw err;
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Accounts payable"
        title="Invoices"
        subtitle="Vendor bills move through approval and payment while amounts and WHT stay encrypted. Vendors only see invoices addressed to their wallet."
        actions={
          <>
            <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
              Refresh
            </Button>
            {canMake && (
              <Button variant="primary" icon="plus" onClick={() => setDraftModal(true)}>
                New invoice
              </Button>
            )}
          </>
        }
      />

      {state.loading && !state.data ? (
        <LoadingBlock label="Loading invoices…" />
      ) : state.error && !state.data ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : (
        <>
          <div className="panel panel--flush">
            <div className="panel__tabs panel__tabs--split">
              <Tabs
                tabs={TABS.map((item) => ({ id: item.id, label: item.label, count: counts[item.id] }))}
                active={tab}
                onChange={(id) => setTab(id as TabId)}
              />
              <div className="panel__filter">
                <Select
                  aria-label="Filter by vendor"
                  value={vendorFilter}
                  onChange={(event) => setVendorFilter(event.target.value)}
                >
                  <option value="ALL">All vendors</option>
                  {vendors.map((vendor) => (
                    <option key={vendor.id} value={vendor.id}>
                      {vendor.legalName}
                    </option>
                  ))}
                </Select>
                {canMake && approvedCount > 0 && (
                  <button
                    type="button"
                    className="text-link text-link--btn"
                    onClick={() => setSelected(new Set(selectable))}
                  >
                    Select all approved ({approvedCount})
                  </button>
                )}
              </div>
            </div>

            {selectedIds.length > 0 && (
              <div className="batch-bar">
                <span className="batch-bar__count">
                  <Icon name="receipt" size={16} />
                  <strong>{selectedIds.length}</strong> approved invoice{selectedIds.length === 1 ? "" : "s"} selected
                </span>
                <div className="batch-bar__actions">
                  <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                    Clear
                  </Button>
                  <Button variant="primary" size="sm" icon="send" onClick={() => setBatchOpen(true)}>
                    Pay batch
                  </Button>
                </div>
              </div>
            )}

            {filtered.length === 0 ? (
              <EmptyState
                icon="receipt"
                title={tab === "ALL" && vendorFilter === "ALL" ? "No invoices yet" : "No invoices match these filters"}
                description={
                  tab === "ALL" && vendorFilter === "ALL"
                    ? "Record an encrypted invoice on-chain, then track its approval, payment and disclosures here."
                    : "Try another status or vendor to see the rest of your accounts payable."
                }
                action={
                  tab !== "ALL" || vendorFilter !== "ALL" ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setTab("ALL");
                        setVendorFilter("ALL");
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : canMake ? (
                    <Button variant="secondary" size="sm" icon="plus" onClick={() => setDraftModal(true)}>
                      New invoice
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      {canMake && <th className="th-check" aria-label="Select for batch payment" />}
                      <th>Invoice</th>
                      <th>Vendor</th>
                      <th>Due date</th>
                      <th>Status</th>
                      <th>Amount</th>
                      <th>WHT</th>
                      <th aria-label="Open invoice" />
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((invoice) => {
                      const selectableRow = canMake && invoice.status === "APPROVED";
                      const checked = selected.has(invoice.id);
                      return (
                        <tr
                          key={invoice.id}
                          className="is-clickable"
                          onClick={() => navigate(`/invoices/${invoice.id}`)}
                        >
                          {canMake && (
                            <td className="td-check" onClick={(event) => event.stopPropagation()}>
                              {selectableRow ? (
                                <input
                                  type="checkbox"
                                  className="checkbox"
                                  checked={checked}
                                  onChange={() => toggle(invoice.id)}
                                  aria-label={`Select invoice ${invoice.invoiceNumber} for batch payment`}
                                />
                              ) : null}
                            </td>
                          )}
                          <td>
                            <div className="cell-strong">{invoice.invoiceNumber}</div>
                            <div className="cell-sub mono">{invoice.onchainInvoiceId.slice(0, 12)}…</div>
                          </td>
                          <td className="cell-muted">
                            {invoice.vendorId ? vendorName.get(invoice.vendorId) ?? "Vendor" : "—"}
                          </td>
                          <td className="cell-muted nowrap">{formatDate(invoice.dueDate)}</td>
                          <td>
                            <StatusPill status={invoice.status} dot />
                          </td>
                          <td>
                            <EncryptedValue value={invoice.amountHandle} />
                          </td>
                          <td className="cell-muted nowrap">{formatBps(invoice.whtBps)}</td>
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
          </div>

          <section className="panel panel--lifecycle">
            <div className="lifecycle-head">
              <span className="lifecycle-head__icon">
                <Icon name="layers" size={18} />
              </span>
              <div>
                <h2 className="section-title">How an invoice gets paid</h2>
                <p className="section-sub">Approved invoices can be paid one by one or in a single batch.</p>
              </div>
            </div>
            <ol className="lifecycle-steps lifecycle-steps--4">
              <li>
                <span>1</span>
                <div>
                  <strong>Draft</strong>
                  <p>The invoice number, vendor and encrypted amount and WHT handles are recorded.</p>
                </div>
              </li>
              <li>
                <span>2</span>
                <div>
                  <strong>Pending approval</strong>
                  <p>An OWNER or APPROVER other than the maker approves or rejects with a note.</p>
                </div>
              </li>
              <li>
                <span>3</span>
                <div>
                  <strong>Approved</strong>
                  <p>The maker records the payment transaction, individually or as a batch.</p>
                </div>
              </li>
              <li>
                <span>4</span>
                <div>
                  <strong>Paid</strong>
                  <p>The vendor can now selectively disclose this invoice to a wallet they choose.</p>
                </div>
              </li>
            </ol>
          </section>
        </>
      )}

      <EncryptedDraftModal
        open={draftModal}
        onClose={() => setDraftModal(false)}
        kind="invoice"
        onOpenExisting={() => setDraftModal(false)}
      />

      <LifecycleModal
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        mode="pay"
        onSubmit={async (payload) => {
          await batchPay(payload.txHash);
        }}
      />
    </>
  );
}
