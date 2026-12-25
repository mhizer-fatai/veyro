import { api } from "../lib/api";
import {
  disclosureStatus,
  formatBps,
  formatDate,
  formatDateTime,
  periodLabel,
  shortAddress,
} from "../lib/format";
import { useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { AuditorAccessView, Disclosure } from "../lib/types";
import { Icon } from "../components/Icon";
import {
  Button,
  EncryptedValue,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionHeader,
  StatusPill,
} from "../components/ui";

interface AuditorData {
  access: AuditorAccessView;
  shared: Disclosure[];
}

function recordName(disclosure: Disclosure): string {
  return disclosure.entityType === "PAYSLIP" ? "Payslip" : "Invoice";
}

export function AuditorConsole() {
  useDocumentTitle("Auditor console");
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;

  const state = useLoad<AuditorData>(async () => {
    const [access, mine] = await Promise.all([
      api.compliance.getAuditorAccess(orgId),
      api.compliance.listMyDisclosures(),
    ]);
    return { access, shared: mine.shared };
  }, [orgId, user?.walletAddress]);

  if (state.loading && !state.data) return <LoadingBlock label="Loading your auditor access…" />;
  if (state.error && !state.data) return <ErrorBlock message={state.error} onRetry={state.reload} />;
  if (!state.data) return null;

  const { access, shared } = state.data;
  const activeShared = shared.filter((item) => disclosureStatus(item).active);

  return (
    <>
      <PageHeader
        eyebrow="Assurance"
        title="Auditor console"
        subtitle={`Scoped view for ${shortAddress(user?.walletAddress, 8, 6)} on ${currentOrg!.name}. You only see the records explicitly granted to your wallet — never the rest of the ledger.`}
        actions={
          <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
            Refresh
          </Button>
        }
      />

      <div className="info-strip">
        <Icon name="shieldCheck" size={16} />
        <p>
          <strong>Read-only by design.</strong> Your approved auditor wallet has no member seat. Amounts are FHE
          ciphertexts; only the records granted to you below are visible, and disclosures expire automatically.
        </p>
      </div>

      <div className="stat-grid stat-grid--3">
        <article className="stat-card stat-card--navy">
          <div className="stat-card__top">
            <span className="stat-card__label">Payroll runs granted</span>
            <span className="stat-card__icon" aria-hidden="true">
              <Icon name="clipboard" size={17} />
            </span>
          </div>
          <div className="stat-card__value">{access.payrollRuns.length}</div>
          <div className="stat-card__caption">Record-scoped grants to your wallet</div>
        </article>
        <article className="stat-card stat-card--emerald">
          <div className="stat-card__top">
            <span className="stat-card__label">Invoices granted</span>
            <span className="stat-card__icon" aria-hidden="true">
              <Icon name="receipt" size={17} />
            </span>
          </div>
          <div className="stat-card__value">{access.invoices.length}</div>
          <div className="stat-card__caption">Vendor invoices shared for review</div>
        </article>
        <article className="stat-card">
          <div className="stat-card__top">
            <span className="stat-card__label">Disclosures active</span>
            <span className="stat-card__icon" aria-hidden="true">
              <Icon name="eye" size={17} />
            </span>
          </div>
          <div className="stat-card__value">{activeShared.length}</div>
          <div className="stat-card__caption">Shared directly by employees or vendors</div>
        </article>
      </div>

      {/* ------------------------------------------------------- Granted payroll */}
      <section className="section-block">
        <SectionHeader
          title={`Granted payroll runs (${access.payrollRuns.length})`}
          subtitle="Each run below was granted to your wallet individually. Handles are encrypted values — only statuses and counterparties are readable."
        />
        {access.payrollRuns.length === 0 ? (
          <div className="panel">
            <div className="mini-empty">
              <Icon name="clipboard" size={18} />
              <p>No payroll runs have been granted to your wallet yet. When a workspace owner or operator grants one, it appears here.</p>
            </div>
          </div>
        ) : (
          <div className="payslip-list">
            {access.payrollRuns.map((run) => (
              <article key={run.id} className="payslip-card">
                <div className="payslip-card__head">
                  <div className="payslip-card__who">
                    <span className="avatar avatar--navy">
                      <Icon name="clipboard" size={17} />
                    </span>
                    <div>
                      <div className="payslip-card__title">
                        <h2>{run.label}</h2>
                        <StatusPill status={run.status} dot />
                      </div>
                      <p>
                        {currentOrg!.name} · {periodLabel(run.periodStart, run.periodEnd)} ·{" "}
                        {run.executedAt ? `executed ${formatDate(run.executedAt)}` : "not executed"}
                      </p>
                    </div>
                  </div>
                  <span className="payslip-card__run mono" title={run.onchainRunId}>
                    Run {shortAddress(run.onchainRunId, 10, 6)}
                  </span>
                </div>

                <div className="handle-grid">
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
                    <span>Budget proof</span>
                    {run.budgetPassed === true ? (
                      <span className="pill pill--emerald pill--dot">Passed</span>
                    ) : run.budgetPassed === false ? (
                      <span className="pill pill--red pill--dot">Failed</span>
                    ) : (
                      <span className="pill pill--neutral">Not certified</span>
                    )}
                  </div>
                </div>

                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Employee wallet</th>
                        <th>Withheld</th>
                        <th>Gross</th>
                        <th>Tax</th>
                        <th>Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {run.payslips.map((payslip) => (
                        <tr key={payslip.id}>
                          <td className="cell-muted">{payslip.position}</td>
                          <td className="mono" title={payslip.walletAddress}>
                            {shortAddress(payslip.walletAddress, 10, 6)}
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
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* ------------------------------------------------------ Granted invoices */}
      <section className="section-block">
        <SectionHeader
          title={`Granted invoices (${access.invoices.length})`}
          subtitle="Vendor invoices granted to your wallet for review."
        />
        <div className="panel panel--flush">
          {access.invoices.length === 0 ? (
            <div className="panel__pad panel__pad--empty">
              <div className="mini-empty">
                <Icon name="receipt" size={18} />
                <p>No invoices have been granted to your wallet yet.</p>
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Due date</th>
                    <th>Status</th>
                    <th>Amount</th>
                    <th>WHT</th>
                    <th>Net payable</th>
                  </tr>
                </thead>
                <tbody>
                  {access.invoices.map((invoice) => (
                    <tr key={invoice.id}>
                      <td>
                        <div className="cell-strong">{invoice.invoiceNumber}</div>
                        <div className="cell-sub mono" title={invoice.onchainInvoiceId}>
                          {shortAddress(invoice.onchainInvoiceId, 10, 6)}
                        </div>
                      </td>
                      <td className="cell-muted nowrap">{formatDate(invoice.dueDate)}</td>
                      <td>
                        <StatusPill status={invoice.status} dot />
                      </td>
                      <td>
                        <EncryptedValue value={invoice.amountHandle} />
                      </td>
                      <td className="nowrap">{formatBps(invoice.whtBps)}</td>
                      <td>
                        <EncryptedValue value={invoice.netHandle} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* ---------------------------------------------------------- Disclosures */}
      <section className="section-block">
        <SectionHeader
          title={`Disclosures shared with your wallet (${activeShared.length})`}
          subtitle="Time-boxed grants made directly by employees for their payslips or vendors for paid invoices."
        />
        <div className="panel panel--flush">
          {activeShared.length === 0 ? (
            <div className="panel__pad panel__pad--empty">
              <div className="mini-empty">
                <Icon name="eye" size={18} />
                <p>
                  No disclosures are currently shared with your wallet. Employees and vendors choose individually what
                  to share and for how long.
                </p>
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Record</th>
                    <th>Granted by</th>
                    <th>Label</th>
                    <th>Granted</th>
                    <th>Expires</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {activeShared.map((disclosure) => {
                    const st = disclosureStatus(disclosure);
                    return (
                      <tr key={disclosure.id}>
                        <td>
                          <div className="cell-strong">{recordName(disclosure)}</div>
                          <div className="cell-sub mono" title={disclosure.entityId}>
                            {shortAddress(disclosure.entityId, 8, 6)}
                          </div>
                        </td>
                        <td className="mono cell-muted" title={disclosure.grantorWallet}>
                          {shortAddress(disclosure.grantorWallet, 8, 6)}
                        </td>
                        <td>{disclosure.label ?? <span className="muted">—</span>}</td>
                        <td className="cell-muted nowrap">{formatDate(disclosure.createdAt)}</td>
                        <td className="cell-muted nowrap">{formatDateTime(disclosure.expiresAt)}</td>
                        <td>
                          <span className={`pill pill--${st.tone} ${st.active ? "pill--dot" : ""}`}>{st.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
