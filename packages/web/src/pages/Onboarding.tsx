import { useMemo, useState, type FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { APP_CONFIG, COUNTRIES, TAX_TEMPLATES } from "../lib/config";
import { formatTbnb, isAddress, percentToBps, roleLabel, shortAddress } from "../lib/format";
import { navigate, useDocumentTitle, useLoad } from "../lib/hooks";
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
  Logo,
  Select,
  Segmented,
  TxLink,
} from "../components/ui";
import type { Auditor, Employee, Member, Vendor } from "../lib/types";

type TeamKind = "APPROVER" | "OPS_ADMIN" | "EMPLOYEE" | "VENDOR" | "AUDITOR";

const TEAM_KINDS: Array<{ id: TeamKind; label: string; icon: "shieldCheck" | "settings" | "user" | "building" | "eye" }> = [
  { id: "APPROVER", label: "Approver", icon: "shieldCheck" },
  { id: "OPS_ADMIN", label: "Ops admin", icon: "settings" },
  { id: "EMPLOYEE", label: "Employee", icon: "user" },
  { id: "VENDOR", label: "Vendor", icon: "building" },
  { id: "AUDITOR", label: "Auditor", icon: "eye" },
];

const DEFAULT_TAX_PERCENT: Record<string, string> = {
  NG_PAYE: "7.5",
  KE_PAYE: "10",
  GH_PAYE: "10",
  CONTRACTOR_0: "0",
};

interface TeamData {
  members: Member[];
  employees: Employee[];
  vendors: Vendor[];
  auditors: Auditor[];
}

const STEPS = [
  { n: 1, label: "Wallet connected", hint: "Signed with SIWE — no password needed." },
  { n: 2, label: "Create workspace", hint: "Name your organization and base currency." },
  { n: 3, label: "Add your team", hint: "Approvers, employees, vendors and auditors." },
  { n: 4, label: "Fund on-chain", hint: "Attach contracts, get gas and working capital." },
];

export function Onboarding() {
  useDocumentTitle("Set up your workspace");
  const { user, orgs, createOrg, updateOrg, refreshOrgs, signOut } = useSession();
  const toast = useToast();

  const [createdOrgId, setCreatedOrgId] = useState<string | null>(null);
  const org = useMemo(
    () => (createdOrgId ? orgs.find((item) => item.id === createdOrgId) : null) ?? orgs[0] ?? null,
    [createdOrgId, orgs],
  );

  const [step, setStep] = useState<number>(() => (orgs.length > 0 ? 3 : 2));
  const [teamKind, setTeamKind] = useState<TeamKind>("APPROVER");

  // Step 2 — workspace form
  const [orgName, setOrgName] = useState("");
  const [countryCode, setCountryCode] = useState("NG");
  const [baseCurrency, setBaseCurrency] = useState("USDC");
  const [orgBusy, setOrgBusy] = useState(false);
  const [orgError, setOrgError] = useState<string | null>(null);

  // Step 3 — team forms
  const [wallet, setWallet] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [taxTemplate, setTaxTemplate] = useState("NG_PAYE");
  const [taxPercent, setTaxPercent] = useState("7.5");
  const [legalName, setLegalName] = useState("");
  const [whtPercent, setWhtPercent] = useState("5");
  const [auditorName, setAuditorName] = useState("");
  const [auditorFirm, setAuditorFirm] = useState("");
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  // Step 4 — funding
  const [contractsBusy, setContractsBusy] = useState(false);
  const [contractsError, setContractsError] = useState<string | null>(null);
  const [gasBusy, setGasBusy] = useState(false);
  const [gasError, setGasError] = useState<string | null>(null);
  const [gasResult, setGasResult] = useState<
    | { status: "sufficient"; balanceWei: string }
    | { status: "sent"; txHash: string | null; amountWei: string }
    | null
  >(null);

  const [refreshing, setRefreshing] = useState(false);

  const team = useLoad<TeamData>(
    async () => {
      const orgId = org!.id;
      const [members, employees, vendors, auditors] = await Promise.all([
        api.orgs.listMembers(orgId),
        api.employees.list(orgId, { limit: 100 }),
        api.vendors.list(orgId, { limit: 100 }),
        api.compliance.listAuditors(orgId),
      ]);
      return {
        members: members.members,
        employees: employees.items,
        vendors: vendors.items,
        auditors: auditors.auditors,
      };
    },
    [org?.id],
    Boolean(org),
  );

  const t = team.data;
  // Directory entries auto-create WORKER / VENDOR memberships. Those people are represented by the
  // employee / vendor chips, so exclude them from the workspace-member chips and count unique wallets.
  const workspaceMembers = t ? t.members.filter((member) => member.role !== "WORKER" && member.role !== "VENDOR") : [];
  const people = new Set<string>();
  for (const member of t?.members ?? []) people.add(member.walletAddress.toLowerCase());
  for (const employee of t?.employees ?? []) people.add(employee.walletAddress.toLowerCase());
  for (const vendor of t?.vendors ?? []) people.add(vendor.walletAddress.toLowerCase());
  for (const auditor of t?.auditors ?? []) if (auditor.approved) people.add(auditor.auditorWallet.toLowerCase());
  const selfWallet = user?.walletAddress.toLowerCase();
  const activeTeamCount = [...people].filter((wallet) => wallet !== selfWallet).length;
  const contractsAttached = Boolean(org?.payrollVaultAddress && org?.invoicePayAddress);

  // -------------------------------------------------------------------------
  // Step 2 submit
  // -------------------------------------------------------------------------
  const submitOrg = async (event: FormEvent) => {
    event.preventDefault();
    setOrgError(null);
    if (orgName.trim().length < 2) {
      setOrgError("Enter your organization's name.");
      return;
    }
    setOrgBusy(true);
    // Keep the onboarding screen mounted once `orgs` becomes non-empty.
    navigate("/onboarding");
    try {
      const created = await createOrg({
        name: orgName.trim(),
        countryCode,
        baseCurrency: baseCurrency as "USDC" | "USDT" | "USD",
      });
      setCreatedOrgId(created.id);
      setStep(3);
      toast.success(`${created.name} is ready. Add your team next.`);
    } catch (err) {
      setOrgError(errorMessage(err));
    } finally {
      setOrgBusy(false);
    }
  };

  // -------------------------------------------------------------------------
  // Step 3 submit
  // -------------------------------------------------------------------------
  const switchKind = (kind: TeamKind) => {
    setTeamKind(kind);
    setTeamError(null);
    setFieldError(null);
  };

  const submitTeam = async (event: FormEvent) => {
    event.preventDefault();
    if (!org) return;
    setTeamError(null);
    setFieldError(null);

    const trimmedWallet = wallet.trim();
    if (!isAddress(trimmedWallet)) {
      setFieldError("Enter a valid 0x wallet address (42 characters).");
      return;
    }
    if (trimmedWallet.toLowerCase() === user?.walletAddress.toLowerCase()) {
      setFieldError("That's your own wallet. Add a different wallet for this person.");
      return;
    }
    if (trimmedWallet.toLowerCase() === org.payrollVaultAddress?.toLowerCase() || trimmedWallet.toLowerCase() === org.invoicePayAddress?.toLowerCase()) {
      setFieldError("That address is a contract, not a person's wallet.");
      return;
    }

    setTeamBusy(true);
    try {
      if (teamKind === "APPROVER" || teamKind === "OPS_ADMIN") {
        await api.orgs.addMember(org.id, { walletAddress: trimmedWallet, role: teamKind });
        toast.success(`${roleLabel(teamKind)} added — they can sign in with that wallet now.`);
      } else if (teamKind === "EMPLOYEE") {
        if (fullName.trim().length < 2) throw new Error("Enter the employee's full name.");
        const bps = percentToBps(taxPercent);
        if (bps === null) throw new Error("Tax rate must be a percentage between 0 and 100.");
        await api.employees.create(org.id, {
          walletAddress: trimmedWallet,
          fullName: fullName.trim(),
          ...(email.trim() ? { email: email.trim() } : {}),
          countryCode: org.countryCode,
          taxTemplateCode: taxTemplate,
          taxBps: bps,
        });
        toast.success(`${fullName.trim()} added to the payroll directory — portal access is automatic.`);
        setFullName("");
        setEmail("");
      } else if (teamKind === "VENDOR") {
        if (legalName.trim().length < 2) throw new Error("Enter the vendor's legal name.");
        const bps = percentToBps(whtPercent);
        if (bps === null) throw new Error("WHT rate must be a percentage between 0 and 100.");
        await api.vendors.create(org.id, {
          legalName: legalName.trim(),
          walletAddress: trimmedWallet,
          countryCode: org.countryCode,
          whtBps: bps,
          ...(email.trim() ? { contactEmail: email.trim() } : {}),
        });
        toast.success(`${legalName.trim()} added — vendor portal access is automatic.`);
        setLegalName("");
        setEmail("");
      } else {
        await api.compliance.addAuditor(org.id, {
          auditorWallet: trimmedWallet,
          ...(auditorName.trim() ? { displayName: auditorName.trim() } : {}),
          ...(auditorFirm.trim() ? { firm: auditorFirm.trim() } : {}),
        });
        toast.success("Auditor approved — they can now see this workspace and whatever you grant them.");
        setAuditorName("");
        setAuditorFirm("");
      }
      setWallet("");
      team.reload();
    } catch (err) {
      const message = errorMessage(err);
      setTeamError(
        message.includes("already an active member")
          ? "That wallet is already an active member of this workspace."
          : message,
      );
    } finally {
      setTeamBusy(false);
    }
  };

  // -------------------------------------------------------------------------
  // Step 4 actions
  // -------------------------------------------------------------------------
  const attachSharedContracts = async () => {
    setContractsError(null);
    setContractsBusy(true);
    try {
      await updateOrg({
        payrollVaultAddress: APP_CONFIG.sharedContracts.payrollVault,
        invoicePayAddress: APP_CONFIG.sharedContracts.invoicePay,
      });
      toast.success("Shared testnet contracts attached to this workspace.");
    } catch (err) {
      setContractsError(errorMessage(err));
    } finally {
      setContractsBusy(false);
    }
  };

  const requestGas = async () => {
    setGasError(null);
    setGasResult(null);
    setGasBusy(true);
    try {
      const result = await api.relayer.requestGas("onboarding");
      if (result.status === "sufficient") {
        setGasResult({ status: "sufficient", balanceWei: result.balanceWei });
        toast.success("Your wallet already has enough tBNB for testnet gas.");
      } else {
        setGasResult({ status: "sent", txHash: result.drip.txHash, amountWei: result.drip.amountWei });
        toast.success("Testnet tBNB drip sent to your wallet.");
      }
    } catch (err) {
      setGasError(errorMessage(err));
    } finally {
      setGasBusy(false);
    }
  };

  const alreadyInTeam = async () => {
    setRefreshing(true);
    try {
      const list = await refreshOrgs();
      if (list.length === 0) {
        toast.toast("No workspace found for this wallet yet. Ask the owner to add this exact address.", "info");
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRefreshing(false);
    }
  };

  const taxHint = TAX_TEMPLATES.find((item) => item.code === taxTemplate)?.hint;

  return (
    <div className="onboarding">
      <header className="onboarding__top">
        <a href="#/" className="onboarding__brand" aria-label="Veyro">
          <Logo size={30} />
        </a>
        <div className="onboarding__wallet">
          <span className="wallet-chip">
            <span className="wallet-chip__dot" aria-hidden="true" />
            <span className="mono">{shortAddress(user?.walletAddress, 6, 4)}</span>
            <span className="wallet-chip__label">Wallet connected</span>
          </span>
          <button type="button" className="text-btn" onClick={() => signOut()}>
            <Icon name="logout" size={14} /> Sign out
          </button>
        </div>
      </header>

      <main className="onboarding__main">
        <div className="onboarding__left">
          <div className="onboarding__intro">
            <p className="eyebrow">Workspace setup</p>
            <h1 className="onboarding__title">Welcome to Veyro.</h1>
            <p className="onboarding__lead">
              Let's set up your confidential finance workspace. It takes a few steps and you can invite the rest of your
              team at any point.
            </p>
          </div>

          <ol className="stepper">
            {STEPS.map((item) => {
              const done = item.n < step || (item.n === 3 && step > 3);
              const active = item.n === step;
              return (
                <li key={item.n} className={`stepper__item ${done ? "is-done" : ""} ${active ? "is-active" : ""}`}>
                  <span className="stepper__marker">{done ? <Icon name="check" size={14} /> : item.n}</span>
                  <div className="stepper__text">
                    <strong>{item.label}</strong>
                    <small>{item.hint}</small>
                  </div>
                </li>
              );
            })}
          </ol>

          <section className="onboard-card">
            {/* ------------------------------------------------ Step 2 */}
            {step === 2 && !org && (
              <form className="form-stack" onSubmit={submitOrg} noValidate>
                <div>
                  <h2 className="card-title">Create your workspace</h2>
                  <p className="card-sub">
                    You'll be its owner. Only you can manage members, approve auditors and change organization
                    settings.
                  </p>
                </div>

                <FormField label="Organization name" htmlFor="org-name" required hint="Use the legal name your bank and auditors will recognize.">
                  <Input
                    id="org-name"
                    value={orgName}
                    onChange={(event) => setOrgName(event.target.value)}
                    placeholder="e.g. Acme Nigeria Ltd"
                    maxLength={120}
                    autoFocus
                  />
                </FormField>

                <div className="form-grid form-grid--2">
                  <FormField label="Country" htmlFor="org-country">
                    <Select id="org-country" value={countryCode} onChange={(event) => setCountryCode(event.target.value)}>
                      {COUNTRIES.map((country) => (
                        <option key={country.code} value={country.code}>
                          {country.name} ({country.code})
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <div className="field">
                    <span className="field__label">Base currency</span>
                    <Segmented
                      ariaLabel="Base currency"
                      value={baseCurrency}
                      onChange={setBaseCurrency}
                      options={[
                        { value: "USDC", label: "USDC" },
                        { value: "USDT", label: "USDT" },
                        { value: "USD", label: "USD" },
                      ]}
                    />
                    <p className="field__hint">Display currency for your workspace. Amounts stay encrypted on-chain.</p>
                  </div>
                </div>

                <FormError message={orgError} />

                <div className="form-actions">
                  <Button variant="primary" type="submit" size="md" loading={orgBusy} icon="arrowRight">
                    Create workspace
                  </Button>
                </div>
              </form>
            )}

            {/* ------------------------------------------------ Step 3 */}
            {step === 3 && org && (
              <div className="form-stack">
                <div>
                  <h2 className="card-title">Add your team</h2>
                  <p className="card-sub">
                    Add the people you work with. Each one can be added now and managed later from Team &amp;
                    directories.
                  </p>
                </div>

                <div className="workspace-summary">
                  <span className="org-tile" aria-hidden="true">
                    {org.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <strong>{org.name}</strong>
                    <small>
                      {org.countryCode} · Base currency {org.baseCurrency} · You are the owner
                    </small>
                  </div>
                  <span className="pill pill--emerald pill--dot">Workspace created</span>
                </div>

                <div className="team-tabs" role="tablist" aria-label="Team member type">
                  {TEAM_KINDS.map((kind) => (
                    <button
                      key={kind.id}
                      type="button"
                      role="tab"
                      aria-selected={teamKind === kind.id}
                      className={`team-tab ${teamKind === kind.id ? "is-active" : ""}`}
                      onClick={() => switchKind(kind.id)}
                    >
                      <Icon name={kind.icon} size={15} />
                      {kind.label}
                    </button>
                  ))}
                </div>

                <p className="team-kind-hint">
                  {teamKind === "APPROVER" &&
                    "Approvers review payroll runs and invoices, and can record budget checks and certifications. They cannot approve requests they made themselves."}
                  {teamKind === "OPS_ADMIN" &&
                    "Ops admins manage employees, vendors and draft runs or invoices. Only the maker who created a request can submit or cancel it."}
                  {teamKind === "EMPLOYEE" &&
                    "Employees get a portal login automatically with this wallet, see their own encrypted payslips and can selectively disclose them."}
                  {teamKind === "VENDOR" &&
                    "Vendors get portal access automatically, see invoices addressed to their wallet and can selectively disclose paid invoices."}
                  {teamKind === "AUDITOR" &&
                    "Auditors only see records you explicitly grant them. They cannot see the workspace by default."}
                </p>

                <form className="form-stack" onSubmit={submitTeam} noValidate>
                  <FormField
                    label={
                      teamKind === "AUDITOR"
                        ? "Auditor wallet address"
                        : teamKind === "EMPLOYEE" || teamKind === "VENDOR"
                          ? "Wallet address"
                          : "Member wallet address"
                    }
                    htmlFor="team-wallet"
                    required
                    error={fieldError}
                    hint="They sign in with this wallet — no email or password required."
                  >
                    <Input
                      id="team-wallet"
                      className="mono input--mono"
                      value={wallet}
                      onChange={(event) => setWallet(event.target.value)}
                      placeholder="0x…"
                      spellCheck={false}
                      autoComplete="off"
                      invalid={Boolean(fieldError)}
                    />
                  </FormField>

                  {(teamKind === "APPROVER" || teamKind === "OPS_ADMIN") && (
                    <AlertBanner tone="emerald" icon="shieldCheck">
                      <span>
                        <strong>{roleLabel(teamKind)}</strong> access is granted immediately. Once added, they will see
                        this workspace the next time they sign in.
                      </span>
                    </AlertBanner>
                  )}

                  {teamKind === "EMPLOYEE" && (
                    <>
                      <div className="form-grid form-grid--2">
                        <FormField label="Full name" htmlFor="emp-name" required>
                          <Input
                            id="emp-name"
                            value={fullName}
                            onChange={(event) => setFullName(event.target.value)}
                            placeholder="e.g. Ada Okafor"
                            maxLength={120}
                          />
                        </FormField>
                        <FormField label="Email" htmlFor="emp-email" hint="Optional">
                          <Input
                            id="emp-email"
                            type="email"
                            value={email}
                            onChange={(event) => setEmail(event.target.value)}
                            placeholder="ada@company.ng"
                            maxLength={200}
                          />
                        </FormField>
                      </div>
                      <div className="form-grid form-grid--2">
                        <FormField label="Tax template" htmlFor="emp-tax" hint={taxHint}>
                          <Select
                            id="emp-tax"
                            value={taxTemplate}
                            onChange={(event) => {
                              setTaxTemplate(event.target.value);
                              setTaxPercent(DEFAULT_TAX_PERCENT[event.target.value] ?? "0");
                            }}
                          >
                            {TAX_TEMPLATES.map((template) => (
                              <option key={template.code} value={template.code}>
                                {template.label}
                              </option>
                            ))}
                          </Select>
                        </FormField>
                        <FormField label="Withholding rate (%)" htmlFor="emp-rate" required hint="Encrypted on-chain with each payslip.">
                          <Input
                            id="emp-rate"
                            type="number"
                            min={0}
                            max={100}
                            step="0.01"
                            value={taxPercent}
                            onChange={(event) => setTaxPercent(event.target.value)}
                          />
                        </FormField>
                      </div>
                    </>
                  )}

                  {teamKind === "VENDOR" && (
                    <>
                      <div className="form-grid form-grid--2">
                        <FormField label="Vendor legal name" htmlFor="vendor-name" required>
                          <Input
                            id="vendor-name"
                            value={legalName}
                            onChange={(event) => setLegalName(event.target.value)}
                            placeholder="e.g. Lagos Logistics Ltd"
                            maxLength={160}
                          />
                        </FormField>
                        <FormField label="Contact email" htmlFor="vendor-email" hint="Optional">
                          <Input
                            id="vendor-email"
                            type="email"
                            value={email}
                            onChange={(event) => setEmail(event.target.value)}
                            placeholder="billing@vendor.com"
                            maxLength={200}
                          />
                        </FormField>
                      </div>
                      <FormField label="Withholding tax rate (%)" htmlFor="vendor-wht" hint="Applied to invoices from this vendor.">
                        <Input
                          id="vendor-wht"
                          type="number"
                          min={0}
                          max={100}
                          step="0.01"
                          value={whtPercent}
                          onChange={(event) => setWhtPercent(event.target.value)}
                        />
                      </FormField>
                    </>
                  )}

                  {teamKind === "AUDITOR" && (
                    <div className="form-grid form-grid--2">
                      <FormField label="Display name" htmlFor="auditor-name" hint="Optional">
                        <Input
                          id="auditor-name"
                          value={auditorName}
                          onChange={(event) => setAuditorName(event.target.value)}
                          placeholder="e.g. Chidi Okeke"
                          maxLength={120}
                        />
                      </FormField>
                      <FormField label="Firm" htmlFor="auditor-firm" hint="Optional">
                        <Input
                          id="auditor-firm"
                          value={auditorFirm}
                          onChange={(event) => setAuditorFirm(event.target.value)}
                          placeholder="e.g. AuditCo"
                          maxLength={120}
                        />
                      </FormField>
                    </div>
                  )}

                  <FormError message={teamError} />

                  <div className="form-actions form-actions--between">
                    <Button variant="primary" type="submit" loading={teamBusy} icon="plus">
                      Add {teamKind === "EMPLOYEE" ? "employee" : teamKind === "VENDOR" ? "vendor" : teamKind === "AUDITOR" ? "auditor" : roleLabel(teamKind).toLowerCase()}
                    </Button>
                    <span className="soft-count">
                      {activeTeamCount} {activeTeamCount === 1 ? "person" : "people"} added so far
                    </span>
                  </div>
                </form>

                {/* Added team overview */}
                <div className="team-added">
                  <div className="team-added__head">
                    <h3>Your workspace so far</h3>
                    {team.loading && <span className="spinner" aria-label="Loading team" />}
                  </div>
                  {team.error && <FormError message={team.error} />}
                  {t && (
                    <ul className="team-chips">
                      {workspaceMembers.map((member) => (
                        <li key={member.userId} className="team-chip">
                          <span className="avatar avatar--mint avatar--sm">
                            {(member.displayName ?? member.walletAddress.slice(2, 4)).slice(0, 2).toUpperCase()}
                          </span>
                          <span>
                            <strong>
                              {member.displayName ?? shortAddress(member.walletAddress)}
                              {member.userId === user?.id ? " (you)" : ""}
                            </strong>
                            <small>{roleLabel(member.role)}</small>
                          </span>
                        </li>
                      ))}
                      {t.employees.length > 0 && (
                        <li className="team-chip">
                          <span className="avatar avatar--navy avatar--sm">
                            <Icon name="user" size={14} />
                          </span>
                          <span>
                            <strong>
                              {t.employees.length} {t.employees.length === 1 ? "employee" : "employees"}
                            </strong>
                            <small>{t.employees.map((e) => e.fullName).slice(0, 2).join(", ")}{t.employees.length > 2 ? "…" : ""}</small>
                          </span>
                        </li>
                      )}
                      {t.vendors.length > 0 && (
                        <li className="team-chip">
                          <span className="avatar avatar--navy avatar--sm">
                            <Icon name="building" size={14} />
                          </span>
                          <span>
                            <strong>
                              {t.vendors.length} {t.vendors.length === 1 ? "vendor" : "vendors"}
                            </strong>
                            <small>{t.vendors.map((v) => v.legalName).slice(0, 2).join(", ")}{t.vendors.length > 2 ? "…" : ""}</small>
                          </span>
                        </li>
                      )}
                      {t.auditors.filter((a) => a.approved).length > 0 && (
                        <li className="team-chip">
                          <span className="avatar avatar--amber avatar--sm">
                            <Icon name="eye" size={14} />
                          </span>
                          <span>
                            <strong>
                              {t.auditors.filter((a) => a.approved).length} approved{" "}
                              {t.auditors.filter((a) => a.approved).length === 1 ? "auditor" : "auditors"}
                            </strong>
                            <small>{t.auditors.filter((a) => a.approved).map((a) => a.displayName ?? a.firm ?? shortAddress(a.auditorWallet)).join(", ")}</small>
                          </span>
                        </li>
                      )}
                    </ul>
                  )}
                  <p className="team-added__note">
                    <Icon name="info" size={14} />
                    {activeTeamCount === 0
                      ? "You can add people now or skip and invite them later from the workspace."
                      : "Everyone gets access as soon as they sign in with their own wallet — nothing to email."}
                  </p>
                </div>

                <div className="form-actions form-actions--between form-actions--top">
                  <Button variant="ghost" onClick={() => setStep(4)}>
                    Skip for now
                  </Button>
                  <Button variant="dark" icon="arrowRight" onClick={() => setStep(4)}>
                    Continue to funding
                  </Button>
                </div>
              </div>
            )}

            {/* ------------------------------------------------ Step 4 */}
            {step === 4 && org && (
              <div className="form-stack">
                <div>
                  <h2 className="card-title">Fund on-chain</h2>
                  <p className="card-sub">
                    Connect your workspace to the live contracts and make sure your wallet has testnet gas. Everything
                    here can be changed later in Settings.
                  </p>
                </div>

                {/* Contracts */}
                <div className={`fund-block ${contractsAttached ? "is-done" : ""}`}>
                  <div className="fund-block__head">
                    <span className="fund-block__icon">
                      <Icon name="link" size={18} />
                    </span>
                    <div>
                      <strong>1 · Attach the contracts</strong>
                      <p>
                        Point this workspace at the deployed <span className="mono">VeyroPayrollVault</span> and{" "}
                        <span className="mono">VeyroInvoicePay</span>.
                      </p>
                    </div>
                    {contractsAttached && <Icon name="checkCircle" size={20} className="fund-ok" />}
                  </div>
                  <div className="addr-list">
                    <div className="addr-row">
                      <span>Payroll vault</span>
                      <span className="mono">{org.payrollVaultAddress ? shortAddress(org.payrollVaultAddress, 10, 6) : "Not set"}</span>
                      {org.payrollVaultAddress && <CopyButton text={org.payrollVaultAddress} label="Copy payroll vault address" />}
                    </div>
                    <div className="addr-row">
                      <span>Invoice pay</span>
                      <span className="mono">{org.invoicePayAddress ? shortAddress(org.invoicePayAddress, 10, 6) : "Not set"}</span>
                      {org.invoicePayAddress && <CopyButton text={org.invoicePayAddress} label="Copy invoice pay address" />}
                    </div>
                  </div>
                  {!contractsAttached ? (
                    <div className="fund-block__actions">
                      <Button variant="secondary" size="sm" icon="sparkle" loading={contractsBusy} onClick={() => void attachSharedContracts()}>
                        Use shared testnet deployment
                      </Button>
                      <span className="fund-hint">Official BSC Testnet addresses shipped with this build.</span>
                    </div>
                  ) : (
                    <p className="fund-ok-text">
                      <Icon name="check" size={14} /> Contracts attached to {org.name}.
                    </p>
                  )}
                  <FormError message={contractsError} />
                </div>

                {/* Gas */}
                <div className="fund-block">
                  <div className="fund-block__head">
                    <span className="fund-block__icon">
                      <Icon name="fuel" size={18} />
                    </span>
                    <div>
                      <strong>2 · Get testnet gas</strong>
                      <p>Transactions on BNB Smart Chain Testnet need a little tBNB for gas.</p>
                    </div>
                    {gasResult?.status === "sufficient" && <Icon name="checkCircle" size={20} className="fund-ok" />}
                  </div>
                  <div className="fund-block__actions">
                    <Button variant="secondary" size="sm" icon="fuel" loading={gasBusy} onClick={() => void requestGas()}>
                      Request tBNB from Gas Station
                    </Button>
                    <a
                      className="text-link"
                      href="https://testnet.bnbchain.org/faucet-smart"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Or use the BNB faucet <Icon name="externalLink" size={12} />
                    </a>
                  </div>
                  {gasResult && (
                    <AlertBanner tone={gasResult.status === "sufficient" ? "emerald" : "emerald"} icon="checkCircle">
                      {gasResult.status === "sufficient" ? (
                        <span>
                          Your wallet already holds <strong>{formatTbnb(gasResult.balanceWei)}</strong> — enough for
                          testnet gas.
                        </span>
                      ) : (
                        <span>
                          Sent <strong>{formatTbnb(gasResult.amountWei)}</strong> to your wallet.{" "}
                          {gasResult.txHash ? (
                            <>
                              Transaction <TxLink hash={gasResult.txHash} />
                            </>
                          ) : (
                            "The transfer is on its way."
                          )}
                        </span>
                      )}
                    </AlertBanner>
                  )}
                  {gasError && (
                    <AlertBanner tone="red" icon="alertTriangle">
                      <span>
                        {gasError}
                        {gasError.toLowerCase().includes("underfunded") &&
                          " — the shared relayer wallet is low on tBNB. Use the BNB faucet above in the meantime."}
                      </span>
                    </AlertBanner>
                  )}
                </div>

                {/* Working capital */}
                <div className="fund-block">
                  <div className="fund-block__head">
                    <span className="fund-block__icon">
                      <Icon name="coins" size={18} />
                    </span>
                    <div>
                      <strong>3 · Add confidential working capital</strong>
                      <p>
                        Wrap <span className="mono">{APP_CONFIG.tokens.underlyingSymbol}</span> into{" "}
                        <span className="mono">{APP_CONFIG.tokens.confidentialSymbol}</span> (ERC-7984) and fund the
                        payroll vault before executing a run.
                      </p>
                    </div>
                  </div>
                  <div className="addr-list">
                    <div className="addr-row">
                      <span>{APP_CONFIG.tokens.confidentialSymbol} (confidential)</span>
                      <span className="mono">{shortAddress(APP_CONFIG.tokens.confidential, 8, 6)}</span>
                      <CopyButton text={APP_CONFIG.tokens.confidential} label="Copy cUSDCMock address" />
                    </div>
                    <div className="addr-row">
                      <span>{APP_CONFIG.tokens.underlyingSymbol} (underlying)</span>
                      <span className="mono">{shortAddress(APP_CONFIG.tokens.underlying, 8, 6)}</span>
                      <CopyButton text={APP_CONFIG.tokens.underlying} label="Copy USDCMock address" />
                    </div>
                    <div className="addr-row">
                      <span>Zama wrapper registry</span>
                      <span className="mono">{shortAddress(APP_CONFIG.tokens.wrapperRegistry, 8, 6)}</span>
                      <CopyButton text={APP_CONFIG.tokens.wrapperRegistry} label="Copy wrapper registry address" />
                    </div>
                  </div>
                  <p className="fund-hint">
                    Only registry-verified confidential wrappers are supported. The shared deployment uses{" "}
                    <span className="mono">cUSDCMock</span>.
                  </p>
                </div>

                <div className="form-actions form-actions--between form-actions--top">
                  <Button variant="ghost" icon="chevronLeft" onClick={() => setStep(3)}>
                    Back to team
                  </Button>
                  <Button variant="primary" size="md" icon="arrowRight" onClick={() => navigate("/dashboard")}>
                    Enter workspace
                  </Button>
                </div>
              </div>
            )}
          </section>

          {step === 2 && (
            <div className="onboarding__already">
              <span>Already added to someone's workspace?</span>
              <button type="button" className="text-link text-link--btn" onClick={() => void alreadyInTeam()} disabled={refreshing}>
                {refreshing ? "Checking…" : "Refresh my workspaces"}
              </button>
            </div>
          )}
        </div>

        {/* ------------------------------------------------ Right panel */}
        <aside className="onboard-aside">
          <div className="onboard-aside__card">
            <p className="eyebrow eyebrow--onDark">What you'll unlock</p>
            <h2 className="onboard-aside__title">Confidential finance, built for how African businesses actually pay.</h2>
            <ul className="onboard-features">
              <li>
                <span className="onboard-features__icon">
                  <Icon name="lock" size={18} />
                </span>
                <div>
                  <strong>Encrypted payroll &amp; vendor payments</strong>
                  <p>Salaries, tax and invoice amounts stay ciphertexts on-chain — never stored in plaintext.</p>
                </div>
              </li>
              <li>
                <span className="onboard-features__icon">
                  <Icon name="shieldCheck" size={18} />
                </span>
                <div>
                  <strong>Homomorphic PAYE &amp; WHT</strong>
                  <p>Withholding is computed on encrypted values. A 1-bit proof shows a run fits the budget.</p>
                </div>
              </li>
              <li>
                <span className="onboard-features__icon">
                  <Icon name="inbox" size={18} />
                </span>
                <div>
                  <strong>Maker-checker approvals</strong>
                  <p>Who requested, who approved and when — all visible and logged. Nobody approves their own request.</p>
                </div>
              </li>
              <li>
                <span className="onboard-features__icon">
                  <Icon name="eye" size={18} />
                </span>
                <div>
                  <strong>Selective disclosure</strong>
                  <p>Employees and vendors share one record with a chosen wallet, for a limited time, revocably.</p>
                </div>
              </li>
            </ul>
            <div className="onboard-aside__foot">
              <Icon name="shieldCheck" size={15} />
              <span>
                Every privileged action writes to an append-only audit log. Metadata only — never amounts.
              </span>
            </div>
          </div>
          <div className="onboard-aside__chains">
            <span className="chain-chip">
              <span className="chain-chip__dot" /> BNB Smart Chain Testnet · 97
            </span>
            <span className="chain-chip">Zama FHEVM v0.14</span>
            <span className="chain-chip">ERC-7984</span>
          </div>
        </aside>
      </main>
    </div>
  );
}
