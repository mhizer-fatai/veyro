import { useEffect, useState } from "react";
import { errorMessage } from "../lib/api";
import {
  getInjectedWallets,
  getLocalWalletAddress,
  onWalletsChanged,
  signInWithInjectedWallet,
  signInWithLocalWallet,
  type InjectedWallet,
  type SignedInSession,
  type WalletKind,
} from "../lib/wallet";
import { shortAddress } from "../lib/format";
import { APP_CONFIG } from "../lib/config";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { AlertBanner, FormError, Spinner } from "./ui";

type Busy = null | "injected" | "local" | "rotate";

export function WalletModal({
  open,
  onClose,
  onSignedIn,
  notice,
}: {
  open: boolean;
  onClose: () => void;
  onSignedIn: (session: SignedInSession, kind: WalletKind) => Promise<void>;
  notice?: string | null;
}) {
  const [wallets, setWallets] = useState<InjectedWallet[]>(() => getInjectedWallets());
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [localAddress, setLocalAddress] = useState<string | null>(() => getLocalWalletAddress());
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(null);
    setWallets(getInjectedWallets());
    setLocalAddress(getLocalWalletAddress());
    const refresh = () => {
      setWallets(getInjectedWallets());
      setLocalAddress(getLocalWalletAddress());
    };
    const off = onWalletsChanged(refresh);
    // EIP-6963 announcements can arrive slightly after the modal opens.
    const timers = [150, 500, 1200].map((ms) => window.setTimeout(refresh, ms));
    return () => {
      off();
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [open]);

  const finish = async (session: SignedInSession, kind: WalletKind) => {
    try {
      await onSignedIn(session, kind);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  const connectInjected = async (wallet: InjectedWallet) => {
    setError(null);
    setBusy("injected");
    try {
      const session = await signInWithInjectedWallet(wallet);
      await finish(session, "injected");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  const connectLocal = async (rotate: boolean) => {
    setError(null);
    setBusy(rotate ? "rotate" : "local");
    try {
      const session = await signInWithLocalWallet({ rotate });
      setLocalAddress(getLocalWalletAddress());
      await finish(session, "local");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy !== null}
      icon="wallet"
      title="Sign in to Veyro"
      subtitle="Connect a wallet and sign a free message to prove it's yours. No password, no email, no gas."
      size="md"
    >
      {notice && (
        <AlertBanner tone="amber">
          <span>{notice}</span>
        </AlertBanner>
      )}

      {wallets.length > 0 && (
        <section className="wallet-section">
          <h3 className="wallet-section__title">Browser wallets</h3>
          <div className="wallet-list">
            {wallets.map((wallet) => (
              <button
                key={wallet.uuid}
                type="button"
                className="wallet-option"
                onClick={() => void connectInjected(wallet)}
                disabled={busy !== null}
              >
                <span className="wallet-option__icon">
                  {wallet.icon ? (
                    <img src={wallet.icon} alt="" width={24} height={24} />
                  ) : (
                    <Icon name="wallet" size={20} />
                  )}
                </span>
                <span className="wallet-option__text">
                  <strong>{wallet.name}</strong>
                  <small>Connect, switch to {APP_CONFIG.networkShort}, sign in</small>
                </span>
                {busy === "injected" ? (
                  <Spinner size={16} />
                ) : (
                  <Icon name="chevronRight" size={16} />
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="wallet-section">
        {wallets.length > 0 && (
          <div className="wallet-divider">
            <span>or try it without an extension</span>
          </div>
        )}
        <div className={`local-wallet-card ${wallets.length === 0 ? "local-wallet-card--lead" : ""}`}>
          <span className="local-wallet-card__icon">
            <Icon name="sparkle" size={20} />
          </span>
          <div className="local-wallet-card__body">
            <strong>Local test wallet</strong>
            <p>
              A browser-generated test wallet that signs a real SIWE message. It is saved only in this browser and works
              for {APP_CONFIG.networkShort} demos.
            </p>
            {localAddress && (
              <p className="local-wallet-card__addr">
                Saved wallet <span className="mono">{shortAddress(localAddress, 8, 6)}</span>
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn btn--dark btn--md"
            onClick={() => void connectLocal(false)}
            disabled={busy !== null}
            data-autofocus
          >
            {busy === "local" ? <span className="spinner spinner--btn" aria-hidden="true" /> : <Icon name="key" size={15} />}
            {localAddress ? "Continue with test wallet" : "Create & sign in"}
          </button>
        </div>

        <button
          type="button"
          className="wallet-advanced-toggle"
          onClick={() => setShowAdvanced((value) => !value)}
          aria-expanded={showAdvanced}
        >
          <Icon name={showAdvanced ? "chevronDown" : "chevronRight"} size={13} />
          Advanced: use a different test wallet
        </button>
        {showAdvanced && (
          <div className="wallet-advanced">
            <p>
              Generates a brand-new test wallet in this browser. {localAddress ? "Your saved test wallet will be replaced" : "Nothing is replaced yet"} — workspaces tied to the old wallet won't be visible unless you switch back with its key.
            </p>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void connectLocal(true)}
              disabled={busy !== null}
            >
              {busy === "rotate" ? <span className="spinner spinner--btn" aria-hidden="true" /> : <Icon name="refresh" size={14} />}
              Generate new test wallet & sign in
            </button>
          </div>
        )}
      </section>

      <FormError message={error} />

      <p className="wallet-footnote">
        <Icon name="shieldCheck" size={14} />
        Veyro never asks for your seed phrase. Signing in only verifies your wallet address; it does not send a
        transaction.
      </p>
    </Modal>
  );
}
