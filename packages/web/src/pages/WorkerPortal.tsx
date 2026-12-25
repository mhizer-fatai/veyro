import { useState } from "react";
import { api } from "../lib/api";
import { formatBps, formatDate, periodLabel, shortAddress } from "../lib/format";
import { navigate, useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { WorkerPayslip } from "../lib/types";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Modal";
import { DisclosureModal } from "../components/dialogs";
import { MyDisclosures } from "../components/MyDisclosures";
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

export function WorkerPortal({ tab }: { tab: "payslips" | "disclosures" }) {
  useDocumentTitle(tab === "payslips" ? "My payslips" : "My disclosures");
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const toast = useToast();
  const [shareTarget, setShareTarget] = useState<WorkerPayslip | null>(null);

  const state = useLoad<WorkerPayslip[]>(async () => {
    const response = await api.payroll.listMyPayslips();
    return response.items;
  }, [orgId, user?.walletAddress]);

  const payslips = state.data ?? [];
  const myWallet = (user?.walletAddress ?? "").toLowerCase();

  return (
    <>
      <PageHeader
        eyebrow="Employee self-service"
        title={tab === "payslips" ? "My payslips" : "My disclosures"}
        subtitle={
          tab === "payslips"
            ? "Only payslips addressed to your wallet appear here. Amounts stay encrypted — even Veyro can't read them."
            : "Records you've chosen to share, and records other people have shared with your wallet."
        }
      />

      <div className="portal-tabs">
        <Tabs
          tabs={[
            { id: "payslips", label: "Payslips", count: payslips.length },
            { id: "disclosures", label: "Disclosures" },
          ]}
          active={tab}
          onChange={(id) => navigate(id === "payslips" ? "/me" : "/me/disclosures")}
        />
      </div>

      {tab === "disclosures" ? (
        <MyDisclosures />
      ) : state.loading && !state.data ? (
        <LoadingBlock label="Loading your payslips…" />
      ) : state.error && !state.data ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : payslips.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon="wallet"
            title="No payslips yet"
            description="When your employer adds this wallet to their payroll directory and a run executes, your encrypted payslips will appear here. Nothing else from the workspace is visible to you."
            action={
              <span className="soft-count">
                Your wallet <span className="mono">{shortAddress(user?.walletAddress, 8, 6)}</span>
              </span>
            }
          />
        </div>
      ) : (
        <div className="payslip-list">
          {payslips.map((payslip) => {
            const executed = payslip.run.status === "EXECUTED";
            const cancelled = payslip.run.status === "CANCELLED";
            const isMine = payslip.walletAddress.toLowerCase() === myWallet;
            return (
              <article key={payslip.id} className={`payslip-card ${cancelled ? "is-cancelled" : ""}`}>
                <div className="payslip-card__head">
                  <div className="payslip-card__who">
                    <span className="avatar avatar--navy">{payslip.run.orgName.slice(0, 2).toUpperCase()}</span>
                    <div>
                      <div className="payslip-card__title">
                        <h2>{payslip.run.label}</h2>
                        <StatusPill status={payslip.run.status} dot />
                      </div>
                      <p>
                        {payslip.run.orgName} · {periodLabel(payslip.run.periodStart, payslip.run.periodEnd)}
                        {executed && payslip.run.executedAt ? ` · paid ${formatDate(payslip.run.executedAt)}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="payslip-card__actions">
                    {executed && isMine ? (
                      <Button variant="secondary" size="sm" icon="eye" onClick={() => setShareTarget(payslip)}>
                        Share this payslip
                      </Button>
                    ) : (
                      <span className="pill pill--neutral">{executed ? "Executed" : cancelled ? "Cancelled" : "Not executed yet"}</span>
                    )}
                  </div>
                </div>

                <div className="handle-grid handle-grid--3 payslip-card__handles">
                  <div className="handle-cell">
                    <span>Gross pay (encrypted)</span>
                    <EncryptedValue value={payslip.grossHandle} />
                  </div>
                  <div className="handle-cell">
                    <span>Tax withheld · {formatBps(payslip.taxBps)} (encrypted)</span>
                    <EncryptedValue value={payslip.taxHandle} />
                  </div>
                  <div className="handle-cell">
                    <span>Net pay (encrypted)</span>
                    <EncryptedValue value={payslip.netHandle} />
                  </div>
                </div>

                <div className="payslip-card__foot">
                  <span>
                    <Icon name="lock" size={14} />
                    {executed
                      ? "Amounts are FHE ciphertexts stored on-chain. Decrypt with your wallet to view them."
                      : cancelled
                        ? "This payroll run was cancelled, so no payment was made."
                        : "This payslip is not payable until the payroll run is approved, certified and executed."}
                  </span>
                  {payslip.run.onchainRunId && (
                    <span className="payslip-card__run mono" title={payslip.run.onchainRunId}>
                      Run {shortAddress(payslip.run.onchainRunId, 10, 6)}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
          <p className="portal-foot-note">
            <Icon name="info" size={14} /> Need to share one of these? Open the payslip after the run is executed and
            choose <strong>Share this payslip</strong>. You choose the viewer wallet and expiry, and you can revoke it at
            any time.
          </p>
        </div>
      )}

      {shareTarget && (
        <DisclosureModal
          open
          onClose={() => setShareTarget(null)}
          kind="payslip"
          subject={`your payslip from “${shareTarget.run.label}” at ${shareTarget.run.orgName}${
            shareTarget.run.executedAt ? `, paid ${formatDate(shareTarget.run.executedAt)}` : ""
          }`}
          onSubmit={async (payload) => {
            await api.payroll.createPayslipDisclosure(shareTarget.run.orgId, shareTarget.run.id, shareTarget.position, payload);
            toast.success(`Payslip shared with ${shortAddress(payload.viewerWallet)} until ${formatDate(payload.expiresAt)}.`);
            state.reload();
          }}
        />
      )}
    </>
  );
}
