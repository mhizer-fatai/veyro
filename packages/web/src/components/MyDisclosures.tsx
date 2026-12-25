import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import { disclosureStatus, formatDateTime, shortAddress } from "../lib/format";
import { useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Disclosure } from "../lib/types";
import { Icon } from "./Icon";
import { ConfirmModal, useToast } from "./Modal";
import { Button, ErrorBlock, LoadingBlock, SectionHeader } from "./ui";

function recordName(disclosure: Disclosure): string {
  return disclosure.entityType === "PAYSLIP" ? "Payslip" : "Invoice";
}

/**
 * Wallet-scoped disclosures for employees and vendors: grants the user made
 * (revocable by them) and grants shared with their wallet.
 */
export function MyDisclosures() {
  const { currentOrg, user } = useSession();
  const toast = useToast();
  const [revokeTarget, setRevokeTarget] = useState<Disclosure | null>(null);
  const [busy, setBusy] = useState(false);

  const state = useLoad<{ granted: Disclosure[]; shared: Disclosure[] }>(
    () => api.compliance.listMyDisclosures(),
    [currentOrg!.id, user?.walletAddress],
  );

  const grantorWallet = (user?.walletAddress ?? "").toLowerCase();

  const revoke = async () => {
    if (!revokeTarget) return;
    setBusy(true);
    try {
      await api.compliance.revokeDisclosure(revokeTarget.orgId, revokeTarget.id);
      toast.success("Disclosure revoked — the viewer can no longer decrypt that record.");
      setRevokeTarget(null);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (state.loading && !state.data) return <LoadingBlock label="Loading disclosures…" />;
  if (state.error && !state.data) return <ErrorBlock message={state.error} onRetry={state.reload} />;
  if (!state.data) return null;

  const { granted, shared } = state.data;
  const activeGranted = granted.filter((item) => disclosureStatus(item).active).length;

  return (
    <>
      <div className="portal-summary">
        <div className="portal-summary__item">
          <span>Active disclosures you granted</span>
          <strong>{activeGranted}</strong>
        </div>
        <div className="portal-summary__item">
          <span>Shared with your wallet</span>
          <strong>{shared.filter((item) => disclosureStatus(item).active).length}</strong>
        </div>
        <div className="portal-summary__item portal-summary__item--note">
          <Icon name="shieldCheck" size={15} />
          <span>Only you can revoke a disclosure you granted. Grants last at most 365 days.</span>
        </div>
      </div>

      <section className="panel panel--flush">
        <div className="panel__pad">
          <SectionHeader
            title={`Granted by you (${granted.length})`}
            subtitle="Records you have shared, who can view them and when access ends."
          />
        </div>
        {granted.length === 0 ? (
          <div className="panel__pad panel__pad--empty">
            <div className="mini-empty">
              <Icon name="eye" size={18} />
              <p>
                You haven't shared anything yet. Open an executed payslip or a paid invoice to grant a wallet
                time-boxed access to that single record.
              </p>
            </div>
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
                {granted.map((disclosure) => {
                  const st = disclosureStatus(disclosure);
                  const mine = disclosure.grantorWallet.toLowerCase() === grantorWallet;
                  return (
                    <tr key={disclosure.id}>
                      <td>
                        <div className="cell-strong">{recordName(disclosure)}</div>
                        <div className="cell-sub mono" title={disclosure.entityId}>
                          {shortAddress(disclosure.entityId, 8, 6)}
                        </div>
                      </td>
                      <td className="mono cell-strong" title={disclosure.viewerWallet}>
                        {shortAddress(disclosure.viewerWallet, 8, 6)}
                      </td>
                      <td>{disclosure.label ?? <span className="muted">—</span>}</td>
                      <td className="cell-muted nowrap">{formatDateTime(disclosure.expiresAt)}</td>
                      <td>
                        <span className={`pill pill--${st.tone} ${st.active ? "pill--dot" : ""}`}>{st.label}</span>
                      </td>
                      <td className="cell-action">
                        {mine && st.active ? (
                          <Button variant="ghost" size="sm" icon="ban" onClick={() => setRevokeTarget(disclosure)}>
                            Revoke
                          </Button>
                        ) : (
                          <span className="cell-muted">{st.label === "Revoked" ? "—" : st.label}</span>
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

      <section className="panel panel--flush">
        <div className="panel__pad">
          <SectionHeader
            title={`Shared with your wallet (${shared.length})`}
            subtitle="Time-boxed grants other people made to your wallet. Decrypt them locally with your wallet — Veyro cannot read them."
          />
        </div>
        {shared.length === 0 ? (
          <div className="panel__pad panel__pad--empty">
            <div className="mini-empty">
              <Icon name="inbox" size={18} />
              <p>Nothing has been shared with your wallet yet. When someone shares a payslip or invoice, it appears here.</p>
            </div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Record</th>
                  <th>Shared by</th>
                  <th>Label</th>
                  <th>Expires</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {shared.map((disclosure) => {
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
      </section>

      <ConfirmModal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => void revoke()}
        loading={busy}
        tone="danger"
        icon="ban"
        title="Revoke this disclosure?"
        confirmLabel="Revoke access"
        description={
          <p>
            <span className="mono">{shortAddress(revokeTarget?.viewerWallet, 8, 6)}</span> will immediately lose the
            ability to decrypt this record. You can share it again later with a new expiration.
          </p>
        }
      />
    </>
  );
}
