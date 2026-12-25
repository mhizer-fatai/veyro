import { useState, type FormEvent } from "react";
import { errorMessage } from "../lib/api";
import { APP_CONFIG, COUNTRIES } from "../lib/config";
import { addressUrl, isAddress, shortAddress, titleCase } from "../lib/format";
import { useDocumentTitle } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Modal";
import {
  AlertBanner,
  Button,
  CopyButton,
  FormError,
  FormField,
  Input,
  PageHeader,
  SectionHeader,
  Select,
} from "../components/ui";

const KYB_OPTIONS = ["UNVERIFIED", "IN_REVIEW", "VERIFIED"] as const;

export function Settings() {
  useDocumentTitle("Workspace settings");
  const { currentOrg, session, user, updateOrg, signOut } = useSession();
  const toast = useToast();
  const org = currentOrg!;
  const canEdit = org.role === "OWNER";

  const [name, setName] = useState(org.name);
  const [countryCode, setCountryCode] = useState(org.countryCode);
  const [baseCurrency, setBaseCurrency] = useState(org.baseCurrency);
  const [kybStatus, setKybStatus] = useState(org.kybStatus);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [vault, setVault] = useState(org.payrollVaultAddress ?? "");
  const [invoicePay, setInvoicePay] = useState(org.invoicePayAddress ?? "");
  const [contractsBusy, setContractsBusy] = useState(false);
  const [contractsError, setContractsError] = useState<string | null>(null);
  const [contractsFieldErrors, setContractsFieldErrors] = useState<Record<string, string>>({});

  const kybChoices = (KYB_OPTIONS as readonly string[]).includes(kybStatus)
    ? [...KYB_OPTIONS]
    : [kybStatus, ...KYB_OPTIONS];
  const countryChoices: Array<{ code: string; name: string }> = COUNTRIES.some((country) => country.code === countryCode)
    ? [...COUNTRIES]
    : [{ code: countryCode, name: countryCode }, ...COUNTRIES];

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setProfileError(null);
    if (name.trim().length < 2) {
      setProfileError("Organization name must be at least 2 characters.");
      return;
    }
    setProfileBusy(true);
    try {
      const updated = await updateOrg({
        name: name.trim(),
        countryCode,
        baseCurrency,
        kybStatus,
      });
      setName(updated.name);
      setCountryCode(updated.countryCode);
      setBaseCurrency(updated.baseCurrency);
      setKybStatus(updated.kybStatus);
      toast.success("Organization profile saved.");
    } catch (err) {
      setProfileError(errorMessage(err));
    } finally {
      setProfileBusy(false);
    }
  };

  const saveContracts = async (event: FormEvent) => {
    event.preventDefault();
    setContractsError(null);
    const errors: Record<string, string> = {};
    const trimmedVault = vault.trim();
    const trimmedInvoice = invoicePay.trim();
    if (trimmedVault && !isAddress(trimmedVault)) errors.vault = "Enter a valid 0x contract address or leave it blank.";
    if (trimmedInvoice && !isAddress(trimmedInvoice)) errors.invoice = "Enter a valid 0x contract address or leave it blank.";
    setContractsFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setContractsBusy(true);
    try {
      const updated = await updateOrg({
        payrollVaultAddress: trimmedVault || null,
        invoicePayAddress: trimmedInvoice || null,
      });
      setVault(updated.payrollVaultAddress ?? "");
      setInvoicePay(updated.invoicePayAddress ?? "");
      toast.success(
        updated.payrollVaultAddress && updated.invoicePayAddress
          ? "Contracts attached to this workspace."
          : "Contract settings saved.",
      );
    } catch (err) {
      setContractsError(errorMessage(err));
    } finally {
      setContractsBusy(false);
    }
  };

  const fillShared = () => {
    setVault(APP_CONFIG.sharedContracts.payrollVault);
    setInvoicePay(APP_CONFIG.sharedContracts.invoicePay);
    setContractsFieldErrors({});
    toast.toast("Shared testnet addresses filled in — press “Save contracts” to attach them.", "info");
  };

  const addressRow = (label: string, address: string, note?: string) => (
    <div className="addr-row" key={label}>
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <a
        className="mono hash-link"
        href={addressUrl(address)}
        target="_blank"
        rel="noreferrer"
        title={address}
      >
        {shortAddress(address, 10, 6)}
        <Icon name="externalLink" size={12} />
      </a>
      <CopyButton text={address} label={`Copy ${label} address`} />
    </div>
  );

  return (
    <>
      <PageHeader
        eyebrow="Workspace"
        title="Settings"
        subtitle={`Organization profile, attached contracts and network details for ${org.name}.`}
      />

      {!canEdit && (
        <AlertBanner tone="info" icon="info">
          <span>
            You're viewing settings as <strong>{titleCase(org.role)}</strong>. Only an owner can change organization or
            contract settings.
          </span>
        </AlertBanner>
      )}

      <div className="detail-grid">
        <div className="detail-main">
          {/* --------------------------------------------------------- Profile */}
          <section className="panel">
            <SectionHeader
              title="Organization profile"
              subtitle="Shown across the workspace and on documents generated for your team and vendors."
            />
            <form className="form-stack" onSubmit={saveProfile} noValidate>
              <FormField label="Organization name" htmlFor="set-name" required>
                <Input
                  id="set-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  disabled={!canEdit}
                  maxLength={120}
                />
              </FormField>
              <div className="form-grid form-grid--3">
                <FormField label="Country" htmlFor="set-country">
                  <Select id="set-country" value={countryCode} onChange={(event) => setCountryCode(event.target.value)} disabled={!canEdit}>
                    {countryChoices.map((country) => (
                      <option key={country.code} value={country.code}>
                        {country.name} ({country.code})
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Base currency" htmlFor="set-currency">
                  <Select id="set-currency" value={baseCurrency} onChange={(event) => setBaseCurrency(event.target.value)} disabled={!canEdit}>
                    {["USDC", "USDT", "USD"].map((currency) => (
                      <option key={currency} value={currency}>
                        {currency}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="KYB status" htmlFor="set-kyb" hint="Workflow tracking only — not on-chain verification.">
                  <Select id="set-kyb" value={kybStatus} onChange={(event) => setKybStatus(event.target.value)} disabled={!canEdit}>
                    {kybChoices.map((status) => (
                      <option key={status} value={status}>
                        {titleCase(status)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              <FormError message={profileError} />
              {canEdit && (
                <div className="form-actions">
                  <Button variant="primary" type="submit" loading={profileBusy}>
                    Save profile
                  </Button>
                </div>
              )}
            </form>
          </section>

          {/* ------------------------------------------------------- Contracts */}
          <section className="panel">
            <SectionHeader
              title="On-chain contracts"
              subtitle="The VeyroPayrollVault and VeyroInvoicePay addresses this workspace uses. Mirrors packages/contracts/deployments/97.json."
              action={
                canEdit ? (
                  <Button variant="secondary" size="sm" icon="sparkle" onClick={fillShared}>
                    Use shared testnet deployment
                  </Button>
                ) : undefined
              }
            />
            <form className="form-stack" onSubmit={saveContracts} noValidate>
              <FormField
                label="VeyroPayrollVault address"
                htmlFor="set-vault"
                error={contractsFieldErrors.vault}
                hint="Confidential payroll runs and PAYE tax escrow live here."
              >
                <Input
                  id="set-vault"
                  className="mono input--mono"
                  value={vault}
                  onChange={(event) => setVault(event.target.value)}
                  disabled={!canEdit}
                  placeholder="0x…"
                  spellCheck={false}
                  autoComplete="off"
                  invalid={Boolean(contractsFieldErrors.vault)}
                />
              </FormField>
              <FormField
                label="VeyroInvoicePay address"
                htmlFor="set-invoice"
                error={contractsFieldErrors.invoice}
                hint="Confidential vendor invoices, WHT and batch payments live here."
              >
                <Input
                  id="set-invoice"
                  className="mono input--mono"
                  value={invoicePay}
                  onChange={(event) => setInvoicePay(event.target.value)}
                  disabled={!canEdit}
                  placeholder="0x…"
                  spellCheck={false}
                  autoComplete="off"
                  invalid={Boolean(contractsFieldErrors.invoice)}
                />
              </FormField>
              <FormError message={contractsError} />
              {canEdit ? (
                <div className="form-actions form-actions--between">
                  <span className="soft-count">
                    {org.payrollVaultAddress && org.invoicePayAddress
                      ? "Both contracts are attached."
                      : "Attach both contracts to enable on-chain workflows."}
                  </span>
                  <Button variant="primary" type="submit" loading={contractsBusy}>
                    Save contracts
                  </Button>
                </div>
              ) : (
                <p className="field__hint">Only an owner can change contract addresses.</p>
              )}
            </form>
            <div className="addr-list addr-list--detached">
              <div className="addr-row">
                <span>Payroll vault status</span>
                <span>
                  {org.payrollVaultAddress ? (
                    <span className="pill pill--emerald pill--dot">Attached</span>
                  ) : (
                    <span className="pill pill--amber">Not attached</span>
                  )}
                </span>
              </div>
              <div className="addr-row">
                <span>Invoice pay status</span>
                <span>
                  {org.invoicePayAddress ? (
                    <span className="pill pill--emerald pill--dot">Attached</span>
                  ) : (
                    <span className="pill pill--amber">Not attached</span>
                  )}
                </span>
              </div>
            </div>
          </section>

          {/* ---------------------------------------------------------- Network */}
          <section className="panel">
            <SectionHeader
              title="Network & verified tokens"
              subtitle="Only Zama registry-verified confidential wrappers are supported. No mock or custom tokens."
            />
            <div className="addr-list">
              <div className="addr-row">
                <span>Network</span>
                <span>
                  {APP_CONFIG.networkName} · chain {APP_CONFIG.chainId}
                </span>
                <span className="addr-row__spacer" />
              </div>
              {addressRow("Confidential token (ERC-7984)", APP_CONFIG.tokens.confidential, `${APP_CONFIG.tokens.confidentialSymbol} — registry-verified wrapper`)}
              {addressRow("Underlying stablecoin", APP_CONFIG.tokens.underlying, `${APP_CONFIG.tokens.underlyingSymbol} — registry underlying`)}
              {addressRow("Zama wrapper registry", APP_CONFIG.tokens.wrapperRegistry)}
              {addressRow("VeyroComplianceACL (shared)", APP_CONFIG.sharedContracts.complianceAcl)}
              {addressRow("VeyroPayrollVault (shared)", APP_CONFIG.sharedContracts.payrollVault)}
              {addressRow("VeyroInvoicePay (shared)", APP_CONFIG.sharedContracts.invoicePay)}
            </div>
          </section>
        </div>

        {/* ---------------------------------------------------------- Side rail */}
        <aside className="detail-side">
          <section className="panel">
            <SectionHeader title="Session" />
            <dl className="facts">
              <div>
                <dt>Signed in wallet</dt>
                <dd className="fact-mono">
                  <span className="mono break">{user?.walletAddress}</span>
                  {user?.walletAddress && <CopyButton text={user.walletAddress} label="Copy wallet address" />}
                </dd>
              </div>
              <div>
                <dt>Wallet type</dt>
                <dd>{session?.walletKind === "local" ? "Local test wallet (this browser only)" : "Browser wallet (EIP-1193)"}</dd>
              </div>
              <div>
                <dt>Membership</dt>
                <dd>{titleCase(org.role)} of {org.name}</dd>
              </div>
              <div>
                <dt>Workspace created</dt>
                <dd>{new Date(org.createdAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</dd>
              </div>
            </dl>
            <div className="form-actions form-actions--top">
              <Button variant="ghost" icon="logout" onClick={() => signOut()}>
                Sign out of this wallet
              </Button>
            </div>
            {session?.walletKind === "local" && (
              <p className="field__hint">
                Your test wallet key is stored only in this browser. Signing out keeps it so you can sign back into the
                same workspaces.
              </p>
            )}
          </section>

          <section className="panel panel--tip">
            <div className="tip">
              <span className="tip__icon">
                <Icon name="shieldCheck" size={16} />
              </span>
              <div>
                <strong>Owner-only changes</strong>
                <p>
                  Organization profile and contract addresses can only be changed by an OWNER. Every update is written
                  to the audit log with your wallet address.
                </p>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}
