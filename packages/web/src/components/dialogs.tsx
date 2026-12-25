import { useEffect, useState, type FormEvent } from "react";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { AlertBanner, Button, FormError, FormField, Input, Select } from "./ui";
import { errorMessage } from "../lib/api";
import { isAddress, shortAddress } from "../lib/format";
import type { Auditor } from "../lib/types";
import { navigate } from "../lib/hooks";

const TX_RE = /^0x[0-9a-fA-F]{64}$/;
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

function useResetOnOpen(open: boolean, reset: () => void) {
  useEffect(() => {
    if (open) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

function localInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Lifecycle transaction recording
// ---------------------------------------------------------------------------

export type LifecycleMode = "budget-check" | "certify" | "execute" | "pay";

export interface LifecyclePayload {
  txHash: string;
  passed?: boolean;
  withinBudgetHandle?: string;
  taxEscrowHandle?: string;
  totalNetHandle?: string;
  totalTaxHandle?: string;
}

const LIFECYCLE_COPY: Record<LifecycleMode, { title: string; subtitle: string; confirm: string; icon: "activity" | "shieldCheck" | "send" | "checkCircle" }> = {
  "budget-check": {
    title: "Record budget check request",
    subtitle: "Paste the transaction hash of the on-chain requestBudgetCheck call for this run.",
    confirm: "Record request",
    icon: "activity",
  },
  certify: {
    title: "Certify the 1-bit budget proof",
    subtitle: "The contract decrypts only a single pass/fail bit. Record what it returned. Only a passing proof certifies the run.",
    confirm: "Record certification",
    icon: "shieldCheck",
  },
  execute: {
    title: "Record payroll execution",
    subtitle: "Paste the transaction hash of the executePayroll call. Optionally attach the encrypted result handles it produced.",
    confirm: "Record execution",
    icon: "send",
  },
  pay: {
    title: "Record invoice payment",
    subtitle: "Paste the transaction hash of the on-chain payment call for this invoice.",
    confirm: "Mark as paid",
    icon: "checkCircle",
  },
};

export function LifecycleModal({
  open,
  onClose,
  mode,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  mode: LifecycleMode;
  onSubmit: (payload: LifecyclePayload) => Promise<void>;
}) {
  const copy = LIFECYCLE_COPY[mode];
  const [txHash, setTxHash] = useState("");
  const [passed, setPassed] = useState<"pass" | "fail">("pass");
  const [withinBudgetHandle, setWithinBudgetHandle] = useState("");
  const [taxEscrowHandle, setTaxEscrowHandle] = useState("");
  const [totalNetHandle, setTotalNetHandle] = useState("");
  const [totalTaxHandle, setTotalTaxHandle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useResetOnOpen(open, () => {
    setTxHash("");
    setPassed("pass");
    setWithinBudgetHandle("");
    setTaxEscrowHandle("");
    setTotalNetHandle("");
    setTotalTaxHandle("");
    setError(null);
    setFieldErrors({});
    setBusy(false);
  });

  const optionalHandle = (value: string): string | undefined => {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!TX_RE.test(txHash.trim())) errors.txHash = "Enter a 0x-prefixed 32-byte transaction hash (66 characters).";
    if (mode === "execute") {
      for (const [key, value] of [
        ["taxEscrowHandle", taxEscrowHandle],
        ["totalNetHandle", totalNetHandle],
        ["totalTaxHandle", totalTaxHandle],
      ] as const) {
        if (value.trim() && !BYTES32_RE.test(value.trim())) errors[key] = "Must be a 0x-prefixed 32-byte handle.";
      }
    }
    if (mode === "certify" && withinBudgetHandle.trim() && !BYTES32_RE.test(withinBudgetHandle.trim())) {
      errors.withinBudgetHandle = "Must be a 0x-prefixed 32-byte handle.";
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        txHash: txHash.trim(),
        ...(mode === "certify" ? { passed: passed === "pass", withinBudgetHandle: optionalHandle(withinBudgetHandle) } : {}),
        ...(mode === "execute"
          ? {
              taxEscrowHandle: optionalHandle(taxEscrowHandle),
              totalNetHandle: optionalHandle(totalNetHandle),
              totalTaxHandle: optionalHandle(totalTaxHandle),
            }
          : {}),
      });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      title={copy.title}
      subtitle={copy.subtitle}
      icon={copy.icon}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="lifecycle-form" loading={busy}>
            {copy.confirm}
          </Button>
        </>
      }
    >
      <form id="lifecycle-form" className="form-stack" onSubmit={submit} noValidate>
        {mode === "certify" && (
          <div className="field">
            <span className="field__label">1-bit proof result</span>
            <div className="choice-cards">
              <label className={`choice-card ${passed === "pass" ? "is-active" : ""}`}>
                <input
                  type="radio"
                  name="budget-result"
                  value="pass"
                  checked={passed === "pass"}
                  onChange={() => setPassed("pass")}
                />
                <span className="choice-card__icon choice-card__icon--ok">
                  <Icon name="checkCircle" size={18} />
                </span>
                <span>
                  <strong>Passed</strong>
                  <small>Run becomes CERTIFIED and can be executed.</small>
                </span>
              </label>
              <label className={`choice-card ${passed === "fail" ? "is-active" : ""}`}>
                <input
                  type="radio"
                  name="budget-result"
                  value="fail"
                  checked={passed === "fail"}
                  onChange={() => setPassed("fail")}
                />
                <span className="choice-card__icon choice-card__icon--bad">
                  <Icon name="ban" size={18} />
                </span>
                <span>
                  <strong>Failed</strong>
                  <small>Run stays uncertified and can only be cancelled.</small>
                </span>
              </label>
            </div>
          </div>
        )}

        <FormField label="Transaction hash" htmlFor="tx-hash" required error={fieldErrors.txHash} hint="Find it in the wallet or on BscScan after the call confirms.">
          <Input
            id="tx-hash"
            className="mono input--mono"
            value={txHash}
            onChange={(event) => setTxHash(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            invalid={Boolean(fieldErrors.txHash)}
            data-autofocus
          />
        </FormField>

        {mode === "certify" && (
          <FormField
            label="Encrypted within-budget handle"
            htmlFor="within-handle"
            error={fieldErrors.withinBudgetHandle}
            hint="Optional. The FHE handle that holds the 1-bit result, if you want it recorded."
          >
            <Input
              id="within-handle"
              className="mono input--mono"
              value={withinBudgetHandle}
              onChange={(event) => setWithinBudgetHandle(event.target.value)}
              placeholder="0x…"
              spellCheck={false}
              autoComplete="off"
              invalid={Boolean(fieldErrors.withinBudgetHandle)}
            />
          </FormField>
        )}

        {mode === "execute" && (
          <>
            <FormField label="Tax escrow handle" htmlFor="escrow-handle" error={fieldErrors.taxEscrowHandle} hint="Optional. Resulting encrypted handle for withheld tax.">
              <Input
                id="escrow-handle"
                className="mono input--mono"
                value={taxEscrowHandle}
                onChange={(event) => setTaxEscrowHandle(event.target.value)}
                placeholder="0x…"
                spellCheck={false}
                autoComplete="off"
                invalid={Boolean(fieldErrors.taxEscrowHandle)}
              />
            </FormField>
            <div className="form-grid form-grid--2">
              <FormField label="Total net handle" htmlFor="net-handle" error={fieldErrors.totalNetHandle}>
                <Input
                  id="net-handle"
                  className="mono input--mono"
                  value={totalNetHandle}
                  onChange={(event) => setTotalNetHandle(event.target.value)}
                  placeholder="0x…"
                  spellCheck={false}
                  autoComplete="off"
                  invalid={Boolean(fieldErrors.totalNetHandle)}
                />
              </FormField>
              <FormField label="Total tax handle" htmlFor="tax-handle" error={fieldErrors.totalTaxHandle}>
                <Input
                  id="tax-handle"
                  className="mono input--mono"
                  value={totalTaxHandle}
                  onChange={(event) => setTotalTaxHandle(event.target.value)}
                  placeholder="0x…"
                  spellCheck={false}
                  autoComplete="off"
                  invalid={Boolean(fieldErrors.totalTaxHandle)}
                />
              </FormField>
            </div>
          </>
        )}

        {error && <AlertBanner tone="red">{error}</AlertBanner>}
        <FormError message={null} />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Auditor per-record access grant
// ---------------------------------------------------------------------------

export function AuditorGrantModal({
  open,
  onClose,
  auditors,
  entityLabel,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  auditors: Auditor[];
  entityLabel: string;
  onSubmit: (input: { auditorWallet: string; txHash: string }) => Promise<void>;
}) {
  const approved = auditors.filter((auditor) => auditor.approved);
  const [auditorWallet, setAuditorWallet] = useState("");
  const [txHash, setTxHash] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useResetOnOpen(open, () => {
    setAuditorWallet("");
    setTxHash("");
    setFieldErrors({});
    setError(null);
    setBusy(false);
  });

  useEffect(() => {
    if (open && approved.length > 0 && !auditorWallet) setAuditorWallet(approved[0]!.auditorWallet);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, approved.length]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!auditorWallet) errors.auditor = "Choose an approved auditor.";
    if (!TX_RE.test(txHash.trim())) errors.txHash = "Enter the transaction hash of the on-chain access grant.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ auditorWallet, txHash: txHash.trim() });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      icon="shieldCheck"
      title="Grant auditor access to this record"
      subtitle={`Mirrors VeyroComplianceACL.grantAuditorAccess for ${entityLabel}. The auditor will only see records explicitly granted to their wallet.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="auditor-grant-form" loading={busy} disabled={approved.length === 0}>
            Record grant
          </Button>
        </>
      }
    >
      {approved.length === 0 ? (
        <AlertBanner tone="amber">
          <div>
            <strong>No approved auditors yet.</strong>
            <p>
              Approve an auditor wallet in{" "}
              <a
                href="#/compliance"
                className="text-link"
                onClick={(event) => {
                  event.preventDefault();
                  onClose();
                  navigate("/compliance");
                }}
              >
                Compliance
              </a>{" "}
              first, then grant them record access here.
            </p>
          </div>
        </AlertBanner>
      ) : (
        <form id="auditor-grant-form" className="form-stack" onSubmit={submit} noValidate>
          <FormField label="Auditor" htmlFor="grant-auditor" required error={fieldErrors.auditor}>
            <Select
              id="grant-auditor"
              value={auditorWallet}
              onChange={(event) => setAuditorWallet(event.target.value)}
              invalid={Boolean(fieldErrors.auditor)}
            >
              {approved.map((auditor) => (
                <option key={auditor.auditorWallet} value={auditor.auditorWallet}>
                  {auditor.displayName ? `${auditor.displayName} — ` : ""}
                  {shortAddress(auditor.auditorWallet, 8, 6)}
                  {auditor.firm ? ` (${auditor.firm})` : ""}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="On-chain grant transaction hash" htmlFor="grant-tx" required error={fieldErrors.txHash}>
            <Input
              id="grant-tx"
              className="mono input--mono"
              value={txHash}
              onChange={(event) => setTxHash(event.target.value)}
              placeholder="0x…"
              spellCheck={false}
              autoComplete="off"
              invalid={Boolean(fieldErrors.txHash)}
            />
          </FormField>
          {error && <AlertBanner tone="red">{error}</AlertBanner>}
        </form>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Selective disclosure grant (payslip owner / paid invoice vendor)
// ---------------------------------------------------------------------------

export interface DisclosurePayload {
  onchainGrantId: string;
  viewerWallet: string;
  label?: string;
  expiresAt: string;
  txHashGranted?: string;
}

export function DisclosureModal({
  open,
  onClose,
  kind,
  subject,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  kind: "payslip" | "invoice";
  subject: string;
  onSubmit: (payload: DisclosurePayload) => Promise<void>;
}) {
  const [viewerWallet, setViewerWallet] = useState("");
  const [label, setLabel] = useState("");
  const [expiresLocal, setExpiresLocal] = useState("");
  const [onchainGrantId, setOnchainGrantId] = useState("");
  const [txHashGranted, setTxHashGranted] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useResetOnOpen(open, () => {
    setViewerWallet("");
    setLabel("");
    setOnchainGrantId("");
    setTxHashGranted("");
    setFieldErrors({});
    setError(null);
    setBusy(false);
    const inThirtyDays = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    inThirtyDays.setSeconds(0, 0);
    setExpiresLocal(localInputValue(inThirtyDays));
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    const trimmedViewer = viewerWallet.trim();
    if (!isAddress(trimmedViewer)) errors.viewer = "Enter a valid 0x wallet address.";
    if (!expiresLocal) errors.expires = "Choose when access should expire.";
    const expiry = expiresLocal ? new Date(expiresLocal) : null;
    if (expiry) {
      const now = Date.now();
      if (expiry.getTime() <= now + 30_000) errors.expires = "Expiry must be in the future.";
      else if (expiry.getTime() > now + 365 * 24 * 60 * 60 * 1000) errors.expires = "Disclosures can last at most 365 days.";
    }
    if (!BYTES32_RE.test(onchainGrantId.trim())) errors.grantId = "Enter the on-chain disclosure grant id (32 bytes).";
    if (txHashGranted.trim() && !TX_RE.test(txHashGranted.trim())) errors.txHash = "Must be a 0x-prefixed 32-byte transaction hash.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || !expiry) return;

    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        onchainGrantId: onchainGrantId.trim(),
        viewerWallet: trimmedViewer.toLowerCase(),
        ...(label.trim() ? { label: label.trim() } : {}),
        expiresAt: expiry.toISOString(),
        ...(txHashGranted.trim() ? { txHashGranted: txHashGranted.trim() } : {}),
      });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      icon="eye"
      title={kind === "payslip" ? "Share this payslip selectively" : "Share this invoice selectively"}
      subtitle={`Grant one wallet time-boxed visibility into ${subject}. Only the ${kind === "payslip" ? "employee" : "vendor"} can grant it, and you can revoke it at any time.`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="disclosure-form" loading={busy} icon="eye">
            Grant disclosure
          </Button>
        </>
      }
    >
      <form id="disclosure-form" className="form-stack" onSubmit={submit} noValidate>
        <FormField
          label="Viewer wallet"
          htmlFor="viewer-wallet"
          required
          error={fieldErrors.viewer}
          hint="The wallet allowed to decrypt this record. It must differ from yours."
        >
          <Input
            id="viewer-wallet"
            className="mono input--mono"
            value={viewerWallet}
            onChange={(event) => setViewerWallet(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            invalid={Boolean(fieldErrors.viewer)}
            data-autofocus
          />
        </FormField>
        <div className="form-grid form-grid--2">
          <FormField label="Label" htmlFor="disclosure-label" hint="Optional, e.g. “Mortgage application”.">
            <Input
              id="disclosure-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="Rental application"
              maxLength={120}
            />
          </FormField>
          <FormField label="Access expires" htmlFor="disclosure-expiry" required error={fieldErrors.expires}>
            <Input
              id="disclosure-expiry"
              type="datetime-local"
              value={expiresLocal}
              onChange={(event) => setExpiresLocal(event.target.value)}
              invalid={Boolean(fieldErrors.expires)}
            />
          </FormField>
        </div>
        <FormField
          label="On-chain disclosure grant id"
          htmlFor="onchain-grant-id"
          required
          error={fieldErrors.grantId}
          hint={kind === "payslip" ? "Returned when you grant access for this payslip in the compliance contract." : "Returned when you grant access for this invoice in the compliance contract."}
        >
          <Input
            id="onchain-grant-id"
            className="mono input--mono"
            value={onchainGrantId}
            onChange={(event) => setOnchainGrantId(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            invalid={Boolean(fieldErrors.grantId)}
          />
        </FormField>
        <FormField label="Grant transaction hash" htmlFor="disclosure-tx" error={fieldErrors.txHash} hint="Optional. Add it so the grant is easy to verify on BscScan.">
          <Input
            id="disclosure-tx"
            className="mono input--mono"
            value={txHashGranted}
            onChange={(event) => setTxHashGranted(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            invalid={Boolean(fieldErrors.txHash)}
          />
        </FormField>
        {error && <AlertBanner tone="red">{error}</AlertBanner>}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Interim "new encrypted draft" explainer (needs in-browser FHE SDK)
// ---------------------------------------------------------------------------

export function EncryptedDraftModal({
  open,
  onClose,
  kind,
  onOpenExisting,
}: {
  open: boolean;
  onClose: () => void;
  kind: "payroll" | "invoice";
  onOpenExisting: () => void;
}) {
  const payroll = kind === "payroll";
  return (
    <Modal
      open={open}
      onClose={onClose}
      icon="lock"
      title={payroll ? "Creating an encrypted payroll run" : "Creating an encrypted invoice"}
      subtitle={
        payroll
          ? "New runs start as encrypted FHE ciphertexts: amounts are encrypted on your device before any contract call."
          : "New invoices are encrypted on your device before the vendor and amounts are recorded on-chain."
      }
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            icon={payroll ? "clipboard" : "receipt"}
            onClick={() => {
              onClose();
              onOpenExisting();
            }}
          >
            {payroll ? "View payroll runs" : "View invoices"}
          </Button>
        </>
      }
    >
      <div className="steps">
        <div className="step-row">
          <span className="step-num">1</span>
          <div>
            <strong>Encrypt amounts in-browser</strong>
            <p>
              Gross, tax and net {payroll ? "pay" : "invoice amounts"} are encrypted locally with the Zama FHE SDK and{" "}
              <span className="mono">cUSDCMock</span>, producing FHE handles — never plaintext.
            </p>
          </div>
        </div>
        <div className="step-row">
          <span className="step-num">2</span>
          <div>
            <strong>Send one wallet transaction</strong>
            <p>
              The {payroll ? "payroll vault" : "invoice contract"} stores the encrypted handles and emits the on-chain
              id{payroll ? " for the run" : " for the invoice"}.
            </p>
          </div>
        </div>
        <div className="step-row">
          <span className="step-num">3</span>
          <div>
            <strong>Record handles here</strong>
            <p>
              The handles and transaction hash are written to Veyro's workflow ledger so the run can be approved,
              budget-checked and executed.
            </p>
          </div>
        </div>
      </div>
      <AlertBanner tone="amber">
        <div>
          <strong>The in-browser encrypted draft builder is coming in the final UI build.</strong>
          <p>
            Until then, {payroll ? "runs" : "invoices"} created through the contracts can be tracked and moved through
            approval, budget check, {payroll ? "execution" : "payment"} and disclosures right here.
          </p>
        </div>
      </AlertBanner>
    </Modal>
  );
}
