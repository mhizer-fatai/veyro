import { useState } from "react";
import { api, ApiError, errorMessage } from "../lib/api";
import { APP_CONFIG } from "../lib/config";
import { formatDateTime, formatTbnb, shortAddress, timeAgo } from "../lib/format";
import { addressUrl } from "../lib/format";
import { useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { DripResult, RelayerStatus } from "../lib/types";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Modal";
import {
  AlertBanner,
  Button,
  CopyButton,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionHeader,
  StatusPill,
  TxLink,
} from "../components/ui";

function formatCooldown(seconds: number): string {
  const unit = (value: number, word: string) => `${value} ${word}${value === 1 ? "" : "s"}`;
  if (seconds >= 86400) return unit(Math.round((seconds / 86400) * 10) / 10, "day");
  if (seconds >= 3600) return unit(Math.round((seconds / 3600) * 10) / 10, "hour");
  if (seconds >= 60) return unit(Math.round(seconds / 60), "min");
  return `${seconds}s`;
}

function isReady(value: string | null): boolean {
  if (!value) return true;
  return new Date(value).getTime() <= Date.now();
}

export function GasStation() {
  useDocumentTitle("Gas station");
  const { currentOrg, user } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [result, setResult] = useState<DripResult | null>(null);

  const state = useLoad<RelayerStatus>(() => api.relayer.status(), [currentOrg!.id]);

  const requestDrip = async () => {
    setBusy(true);
    setError(null);
    setErrorCode(null);
    setResult(null);
    try {
      const response = await api.relayer.requestGas("dashboard");
      setResult(response);
      if (response.status === "sufficient") {
        toast.success("Your wallet already has enough tBNB for testnet gas.");
      } else {
        toast.success(`Sent ${formatTbnb(response.drip.amountWei)} to your wallet.`);
      }
      state.reload();
    } catch (err) {
      setError(errorMessage(err));
      setErrorCode(err instanceof ApiError ? err.code : null);
    } finally {
      setBusy(false);
    }
  };

  const status = state.data;

  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Gas station"
        subtitle="A small testnet tBNB drip so new wallets can pay gas on BNB Smart Chain Testnet. Sponsored by the backend relayer — no real value."
        actions={
          <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
            Refresh
          </Button>
        }
      />

      {state.loading && !status ? (
        <LoadingBlock label="Checking relayer status…" />
      ) : state.error && !status ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : status ? (
        <>
          {!status.enabled && (
            <AlertBanner tone="amber" icon="alertTriangle">
              <div>
                <strong>The Gas Station relayer is disabled on this deployment.</strong>
                <p>You can still fund your wallet from the BNB Smart Chain Testnet faucet.</p>
              </div>
            </AlertBanner>
          )}

          <div className="gas-grid">
            <article className="gas-card">
              <div className="gas-card__top">
                <span className="gas-card__label">Relayer status</span>
                <span className="gas-card__icon">
                  <Icon name="fuel" size={17} />
                </span>
              </div>
              <div className="gas-card__value">
                <StatusPill status={status.enabled ? "ACTIVE" : "REVOKED"} label={status.enabled ? "Online" : "Disabled"} dot />
              </div>
              <div className="gas-card__caption">Chain {status.chainId} · {APP_CONFIG.networkShort}</div>
            </article>
            <article className="gas-card">
              <div className="gas-card__top">
                <span className="gas-card__label">Drip amount</span>
                <span className="gas-card__icon">
                  <Icon name="coins" size={17} />
                </span>
              </div>
              <div className="gas-card__value gas-card__value--num">{formatTbnb(status.dripWei)}</div>
              <div className="gas-card__caption">Sent once per eligible wallet</div>
            </article>
            <article className="gas-card">
              <div className="gas-card__top">
                <span className="gas-card__label">Relayer balance</span>
                <span className="gas-card__icon">
                  <Icon name="wallet" size={17} />
                </span>
              </div>
              <div className="gas-card__value gas-card__value--num">
                {status.relayerBalanceWei !== null ? formatTbnb(status.relayerBalanceWei) : "Unavailable"}
              </div>
              <div className="gas-card__caption">
                {status.relayerBalanceWei !== null && BigInt(status.relayerBalanceWei) < BigInt(status.dripWei)
                  ? "Below one drip — relayer needs tBNB"
                  : "Feeds the drip pool"}
              </div>
            </article>
            <article className="gas-card">
              <div className="gas-card__top">
                <span className="gas-card__label">Cooldown</span>
                <span className="gas-card__icon">
                  <Icon name="clock" size={17} />
                </span>
              </div>
              <div className="gas-card__value gas-card__value--num">{formatCooldown(status.cooldownSeconds)}</div>
              <div className="gas-card__caption">Between drips per wallet</div>
            </article>
          </div>

          <div className="detail-grid">
            <div className="detail-main">
              <section className="panel">
                <SectionHeader
                  title="Request testnet gas"
                  subtitle={`Gas Station tops up your wallet (${shortAddress(user?.walletAddress, 8, 6)}) with a small tBNB drip when its balance is below ${formatTbnb(status.minBalanceWei)}.`}
                />

                <div className="gas-request">
                  <div className="gas-request__wallet">
                    <span className="gas-request__icon">
                      <Icon name="wallet" size={18} />
                    </span>
                    <div>
                      <strong>Your signing wallet</strong>
                      <span className="mono" title={user?.walletAddress}>
                        {user?.walletAddress}
                      </span>
                    </div>
                    {user?.walletAddress && <CopyButton text={user.walletAddress} label="Copy your wallet address" />}
                  </div>

                  <div className="gas-request__eligibility">
                    <div>
                      <span>Next eligible</span>
                      <strong>
                        {isReady(status.nextEligibleAt)
                          ? "Now — ready to request"
                          : formatDateTime(status.nextEligibleAt)}
                      </strong>
                    </div>
                    <div>
                      <span>Daily budget</span>
                      <strong>{formatTbnb(status.dailyBudgetWei)}</strong>
                    </div>
                    <div>
                      <span>Minimum balance</span>
                      <strong>{formatTbnb(status.minBalanceWei)}</strong>
                    </div>
                  </div>

                  <div className="gas-request__actions">
                    <Button
                      variant="primary"
                      size="md"
                      icon="fuel"
                      loading={busy}
                      disabled={!status.enabled}
                      onClick={() => void requestDrip()}
                    >
                      Request tBNB drip
                    </Button>
                    <a
                      className="text-link"
                      href="https://testnet.bnbchain.org/faucet-smart"
                      target="_blank"
                      rel="noreferrer"
                    >
                      BNB Chain faucet <Icon name="externalLink" size={12} />
                    </a>
                  </div>

                  {result?.status === "sufficient" && (
                    <AlertBanner tone="emerald" icon="checkCircle">
                      <span>
                        No drip needed — your wallet already holds{" "}
                        <strong>{formatTbnb(result.balanceWei)}</strong>, above the minimum balance.
                      </span>
                    </AlertBanner>
                  )}
                  {result?.status === "sent" && (
                    <AlertBanner tone="emerald" icon="checkCircle">
                      <div>
                        <strong>
                          Sent {formatTbnb(result.drip.amountWei)} to {shortAddress(result.drip.walletAddress, 8, 6)}.
                        </strong>
                        <p>
                          {result.drip.txHash ? (
                            <>
                              Transaction <TxLink hash={result.drip.txHash} /> · status{" "}
                              <StatusPill status={result.drip.status} dot />
                            </>
                          ) : (
                            "The relayer accepted the request; the transaction hash will appear in the history below."
                          )}
                        </p>
                      </div>
                    </AlertBanner>
                  )}
                  {error && (
                    <AlertBanner tone={errorCode === "relayer_underfunded" ? "amber" : "red"} icon="alertTriangle">
                      <div>
                        <strong>{error}</strong>
                        {errorCode === "relayer_underfunded" && (
                          <p>
                            The shared relayer wallet is low on tBNB. Use the BNB Chain faucet above to fund your
                            wallet in the meantime.
                          </p>
                        )}
                        {(errorCode === "rate_limited" || errorCode === "too_many_requests") && (
                          <p>Gas Station allows a limited number of requests per minute. Wait a moment and try again.</p>
                        )}
                      </div>
                    </AlertBanner>
                  )}
                </div>
              </section>

              <section className="panel">
                <SectionHeader
                  title="Your last drip"
                  subtitle="Every drip is recorded against your wallet and written to the audit log."
                />
                {status.lastDrip ? (
                  <dl className="facts facts--inline">
                    <div>
                      <dt>Amount</dt>
                      <dd className="strong">{formatTbnb(status.lastDrip.amountWei)}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <StatusPill status={status.lastDrip.status} dot />
                      </dd>
                    </div>
                    <div>
                      <dt>Requested</dt>
                      <dd>{timeAgo(status.lastDrip.createdAt)}</dd>
                    </div>
                    <div>
                      <dt>Reason</dt>
                      <dd>{status.lastDrip.reason}</dd>
                    </div>
                    <div>
                      <dt>Transaction</dt>
                      <dd>
                        <TxLink hash={status.lastDrip.txHash} />
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <div className="mini-empty">
                    <Icon name="fuel" size={18} />
                    <p>You haven't requested a gas drip from this wallet yet. It's free on testnet.</p>
                  </div>
                )}
              </section>
            </div>

            <aside className="detail-side">
              <section className="panel">
                <SectionHeader title="Relayer details" />
                <dl className="facts">
                  <div>
                    <dt>Relayer address</dt>
                    <dd className="fact-mono">
                      {status.relayerAddress ? (
                        <>
                          <a
                            className="mono hash-link break"
                            href={addressUrl(status.relayerAddress)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {status.relayerAddress}
                            <Icon name="externalLink" size={12} />
                          </a>
                          <CopyButton text={status.relayerAddress} label="Copy relayer address" />
                        </>
                      ) : (
                        <span className="muted">Not configured</span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Chain</dt>
                    <dd>
                      {APP_CONFIG.networkName} · {status.chainId}
                    </dd>
                  </div>
                  <div>
                    <dt>Cooldown</dt>
                    <dd>{formatCooldown(status.cooldownSeconds)}</dd>
                  </div>
                  <div>
                    <dt>Daily budget</dt>
                    <dd>{formatTbnb(status.dailyBudgetWei)}</dd>
                  </div>
                </dl>
              </section>

              <section className="panel panel--tip">
                <div className="tip">
                  <span className="tip__icon">
                    <Icon name="info" size={16} />
                  </span>
                  <div>
                    <strong>Testnet tBNB only</strong>
                    <p>
                      tBNB has no real-world value and cannot be bridged to mainnet. Drips are rate-limited per wallet
                      and capped by a daily budget. If the shared relayer runs dry, use the{" "}
                      <a
                        className="text-link"
                        href="https://testnet.bnbchain.org/faucet-smart"
                        target="_blank"
                        rel="noreferrer"
                      >
                        BNB Chain faucet
                      </a>
                      .
                    </p>
                  </div>
                </div>
              </section>
            </aside>
          </div>
        </>
      ) : null}
    </>
  );
}
