import { useMemo, useState, type FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { COUNTRIES } from "../lib/config";
import { bpsToPercentInput, formatBps, formatDate, isAddress, percentToBps, shortAddress } from "../lib/format";
import { useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Vendor } from "../lib/types";
import { Icon } from "../components/Icon";
import { Modal, useToast } from "../components/Modal";
import {
  AlertBanner,
  Button,
  EmptyState,
  ErrorBlock,
  FormField,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  StatusPill,
  Tabs,
} from "../components/ui";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function AddVendorModal({
  orgId,
  countryCode,
  onClose,
  onDone,
}: {
  orgId: string;
  countryCode: string;
  onClose: () => void;
  onDone: (vendor: Vendor) => void;
}) {
  const [legalName, setLegalName] = useState("");
  const [walletAddress, setWalletAddress] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [vendorCountry, setVendorCountry] = useState(countryCode);
  const [taxId, setTaxId] = useState("");
  const [whtPercent, setWhtPercent] = useState("5");
  const [terms, setTerms] = useState("30");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (legalName.trim().length < 2) errors.name = "Enter the vendor's legal name.";
    if (!isAddress(walletAddress)) errors.wallet = "Enter a valid 0x wallet address.";
    if (contactEmail.trim() && !EMAIL_RE.test(contactEmail.trim())) errors.email = "Enter a valid email or leave it blank.";
    const whtBps = percentToBps(whtPercent);
    if (whtBps === null) errors.wht = "Enter a percentage between 0 and 100.";
    const termsDays = Number(terms);
    if (!Number.isInteger(termsDays) || termsDays < 0 || termsDays > 365) errors.terms = "Payment terms must be a whole number of days (0–365).";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || whtBps === null) return;

    setBusy(true);
    setError(null);
    try {
      const created = await api.vendors.create(orgId, {
        legalName: legalName.trim(),
        walletAddress: walletAddress.trim().toLowerCase(),
        countryCode: vendorCountry,
        ...(taxId.trim() ? { taxId: taxId.trim() } : {}),
        ...(contactEmail.trim() ? { contactEmail: contactEmail.trim() } : {}),
        whtBps,
        paymentTermsDays: termsDays,
      });
      onDone(created.vendor);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      icon="building"
      title="Add a vendor"
      subtitle="Links a wallet to a payee in your accounts payable. The vendor gets portal access automatically and only sees invoices addressed to that wallet."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="add-vendor-form" loading={busy} icon="plus">
            Add vendor
          </Button>
        </>
      }
    >
      <form id="add-vendor-form" className="form-stack" onSubmit={submit} noValidate>
        <FormField label="Legal name" htmlFor="av-name" required error={fieldErrors.name}>
          <Input
            id="av-name"
            value={legalName}
            onChange={(event) => setLegalName(event.target.value)}
            placeholder="e.g. Lagos Logistics Ltd"
            maxLength={160}
            invalid={Boolean(fieldErrors.name)}
            data-autofocus
          />
        </FormField>
        <FormField
          label="Vendor wallet address"
          htmlFor="av-wallet"
          required
          error={fieldErrors.wallet}
          hint="Payments and the vendor's portal are tied to this wallet."
        >
          <Input
            id="av-wallet"
            className="mono input--mono"
            value={walletAddress}
            onChange={(event) => setWalletAddress(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            invalid={Boolean(fieldErrors.wallet)}
          />
        </FormField>
        <div className="form-grid form-grid--2">
          <FormField label="Country" htmlFor="av-country">
            <Select id="av-country" value={vendorCountry} onChange={(event) => setVendorCountry(event.target.value)}>
              {COUNTRIES.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name} ({country.code})
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Tax ID / TIN" htmlFor="av-taxid" hint="Optional">
            <Input id="av-taxid" value={taxId} onChange={(event) => setTaxId(event.target.value)} placeholder="e.g. TIN-1234567" maxLength={60} />
          </FormField>
        </div>
        <div className="form-grid form-grid--2">
          <FormField label="Withholding tax (%)" htmlFor="av-wht" required error={fieldErrors.wht} hint="Applied to invoices from this vendor.">
            <Input
              id="av-wht"
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={whtPercent}
              onChange={(event) => setWhtPercent(event.target.value)}
              invalid={Boolean(fieldErrors.wht)}
            />
          </FormField>
          <FormField label="Payment terms (days)" htmlFor="av-terms" required error={fieldErrors.terms}>
            <Input
              id="av-terms"
              type="number"
              min={0}
              max={365}
              step="1"
              value={terms}
              onChange={(event) => setTerms(event.target.value)}
              invalid={Boolean(fieldErrors.terms)}
            />
          </FormField>
        </div>
        <FormField label="Contact email" htmlFor="av-email" error={fieldErrors.email} hint="Optional. Used for payment reminders only.">
          <Input
            id="av-email"
            type="email"
            value={contactEmail}
            onChange={(event) => setContactEmail(event.target.value)}
            placeholder="billing@vendor.com"
            maxLength={200}
            invalid={Boolean(fieldErrors.email)}
          />
        </FormField>
        {error && <AlertBanner tone="red">{error}</AlertBanner>}
      </form>
    </Modal>
  );
}

function EditVendorModal({
  orgId,
  vendor,
  onClose,
  onDone,
}: {
  orgId: string;
  vendor: Vendor;
  onClose: () => void;
  onDone: (vendor: Vendor) => void;
}) {
  const [legalName, setLegalName] = useState(vendor.legalName);
  const [country, setCountry] = useState(vendor.countryCode);
  const [taxId, setTaxId] = useState(vendor.taxId ?? "");
  const [contactEmail, setContactEmail] = useState(vendor.contactEmail ?? "");
  const [whtPercent, setWhtPercent] = useState(bpsToPercentInput(vendor.whtBps));
  const [terms, setTerms] = useState(String(vendor.paymentTermsDays));
  const [status, setStatus] = useState(vendor.status);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (legalName.trim().length < 2) errors.name = "Enter the vendor's legal name.";
    if (contactEmail.trim() && !EMAIL_RE.test(contactEmail.trim())) errors.email = "Enter a valid email or leave it blank.";
    const whtBps = percentToBps(whtPercent);
    if (whtBps === null) errors.wht = "Enter a percentage between 0 and 100.";
    const termsDays = Number(terms);
    if (!Number.isInteger(termsDays) || termsDays < 0 || termsDays > 365) errors.terms = "Payment terms must be a whole number of days (0–365).";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || whtBps === null) return;

    setBusy(true);
    setError(null);
    try {
      const updated = await api.vendors.update(orgId, vendor.id, {
        legalName: legalName.trim(),
        countryCode: country,
        taxId: taxId.trim() || null,
        contactEmail: contactEmail.trim() || null,
        whtBps,
        paymentTermsDays: termsDays,
        status,
      });
      onDone(updated.vendor);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      icon="edit"
      title={`Edit ${vendor.legalName}`}
      subtitle={`Wallet ${shortAddress(vendor.walletAddress, 8, 6)} stays linked to this vendor.`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="edit-vendor-form" loading={busy}>
            Save changes
          </Button>
        </>
      }
    >
      <form id="edit-vendor-form" className="form-stack" onSubmit={submit} noValidate>
        <FormField label="Legal name" htmlFor="ev-name" required error={fieldErrors.name}>
          <Input id="ev-name" value={legalName} onChange={(event) => setLegalName(event.target.value)} maxLength={160} invalid={Boolean(fieldErrors.name)} />
        </FormField>
        <div className="form-grid form-grid--2">
          <FormField label="Country" htmlFor="ev-country">
            <Select id="ev-country" value={country} onChange={(event) => setCountry(event.target.value)}>
              {COUNTRIES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name} ({item.code})
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Status" htmlFor="ev-status">
            <Select id="ev-status" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="SUSPENDED">Suspended</option>
            </Select>
          </FormField>
        </div>
        <div className="form-grid form-grid--2">
          <FormField label="Tax ID / TIN" htmlFor="ev-taxid">
            <Input id="ev-taxid" value={taxId} onChange={(event) => setTaxId(event.target.value)} placeholder="Optional" maxLength={60} />
          </FormField>
          <FormField label="Contact email" htmlFor="ev-email" error={fieldErrors.email}>
            <Input id="ev-email" type="email" value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} placeholder="Optional" maxLength={200} invalid={Boolean(fieldErrors.email)} />
          </FormField>
        </div>
        <div className="form-grid form-grid--2">
          <FormField label="Withholding tax (%)" htmlFor="ev-wht" required error={fieldErrors.wht}>
            <Input id="ev-wht" type="number" min={0} max={100} step="0.01" value={whtPercent} onChange={(event) => setWhtPercent(event.target.value)} invalid={Boolean(fieldErrors.wht)} />
          </FormField>
          <FormField label="Payment terms (days)" htmlFor="ev-terms" required error={fieldErrors.terms}>
            <Input id="ev-terms" type="number" min={0} max={365} step="1" value={terms} onChange={(event) => setTerms(event.target.value)} invalid={Boolean(fieldErrors.terms)} />
          </FormField>
        </div>
        {vendor.status !== "ACTIVE" && (
          <AlertBanner tone="amber" icon="info">
            This vendor is {vendor.status.toLowerCase()}. Only active vendors can be used on new invoices.
          </AlertBanner>
        )}
        {error && <AlertBanner tone="red">{error}</AlertBanner>}
      </form>
    </Modal>
  );
}

type VendorTab = "ALL" | "ACTIVE" | "INACTIVE" | "SUSPENDED";

export function Vendors() {
  useDocumentTitle("Vendors");
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const role = currentOrg!.role;
  const canWrite = role === "OWNER" || role === "OPS_ADMIN";
  const toast = useToast();

  const [tab, setTab] = useState<VendorTab>("ALL");
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Vendor | null>(null);

  const state = useLoad<Vendor[]>(async () => {
    const response = await api.vendors.list(orgId, { limit: 100 });
    return response.items;
  }, [orgId]);

  const vendors = useMemo(() => state.data ?? [], [state.data]);
  const counts = useMemo(() => {
    const map: Record<VendorTab, number> = { ALL: vendors.length, ACTIVE: 0, INACTIVE: 0, SUSPENDED: 0 };
    for (const vendor of vendors) {
      if (vendor.status === "ACTIVE") map.ACTIVE += 1;
      else if (vendor.status === "INACTIVE") map.INACTIVE += 1;
      else if (vendor.status === "SUSPENDED") map.SUSPENDED += 1;
    }
    return map;
  }, [vendors]);

  const query = search.trim().toLowerCase();
  const filtered = vendors.filter(
    (vendor) =>
      (tab === "ALL" || vendor.status === tab) &&
      (!query ||
        vendor.legalName.toLowerCase().includes(query) ||
        vendor.walletAddress.toLowerCase().includes(query) ||
        (vendor.contactEmail ?? "").toLowerCase().includes(query) ||
        (vendor.taxId ?? "").toLowerCase().includes(query)),
  );

  return (
    <>
      <PageHeader
        eyebrow="People"
        title="Vendors"
        subtitle="Suppliers you pay in confidential stablecoins. Withholding tax is set per vendor and applied to each invoice."
        actions={
          <>
            <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
              Refresh
            </Button>
            {canWrite && (
              <Button variant="primary" icon="building" onClick={() => setAddOpen(true)}>
                Add vendor
              </Button>
            )}
          </>
        }
      />

      {state.loading && !state.data ? (
        <LoadingBlock label="Loading vendors…" />
      ) : state.error && !state.data ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : (
        <div className="panel panel--flush">
          <div className="panel__tabs panel__tabs--split">
            <Tabs
              tabs={[
                { id: "ALL", label: "All", count: counts.ALL },
                { id: "ACTIVE", label: "Active", count: counts.ACTIVE },
                { id: "INACTIVE", label: "Inactive", count: counts.INACTIVE },
                { id: "SUSPENDED", label: "Suspended", count: counts.SUSPENDED },
              ]}
              active={tab}
              onChange={(id) => setTab(id as VendorTab)}
            />
            <div className="panel__filter">
              <div className="search-field">
                <Icon name="search" size={15} />
                <input
                  type="search"
                  className="search-field__input"
                  placeholder="Search vendor, wallet, email…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label="Search vendors"
                />
              </div>
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon="building"
              title={vendors.length === 0 ? "No vendors yet" : "No vendors match your search"}
              description={
                vendors.length === 0
                  ? "Add suppliers you pay so you can record encrypted invoices against them and let them sign in to their own portal."
                  : "Try a different status or clear the search."
              }
              action={
                vendors.length === 0 && canWrite ? (
                  <Button variant="secondary" size="sm" icon="building" onClick={() => setAddOpen(true)}>
                    Add vendor
                  </Button>
                ) : vendors.length > 0 && (search || tab !== "ALL") ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSearch("");
                      setTab("ALL");
                    }}
                  >
                    Clear filters
                  </Button>
                ) : !canWrite && vendors.length === 0 ? (
                  <span className="muted">An owner or ops admin can add vendors.</span>
                ) : undefined
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>Country</th>
                    <th>WHT</th>
                    <th>Payment terms</th>
                    <th>Contact</th>
                    <th>Status</th>
                    <th>Added</th>
                    {canWrite && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((vendor) => {
                    const isMe = vendor.walletAddress.toLowerCase() === (user?.walletAddress ?? "").toLowerCase();
                    return (
                      <tr key={vendor.id}>
                        <td>
                          <div className="person-cell">
                            <span className="avatar avatar--navy">{vendor.legalName.slice(0, 2).toUpperCase()}</span>
                            <div>
                              <div className="cell-strong">
                                {vendor.legalName}
                                {isMe && <span className="you-tag">You</span>}
                              </div>
                              <div className="cell-sub mono" title={vendor.walletAddress}>
                                {shortAddress(vendor.walletAddress, 8, 6)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="cell-muted">{vendor.countryCode}</td>
                        <td className="nowrap">{formatBps(vendor.whtBps)}</td>
                        <td className="nowrap">{vendor.paymentTermsDays} days</td>
                        <td className="cell-muted">{vendor.contactEmail ?? <span className="muted">—</span>}</td>
                        <td>
                          <StatusPill status={vendor.status} dot />
                        </td>
                        <td className="cell-muted nowrap">{formatDate(vendor.createdAt)}</td>
                        {canWrite && (
                          <td className="cell-action">
                            <Button variant="ghost" size="sm" icon="edit" onClick={() => setEditing(vendor)}>
                              Edit
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="info-strip">
        <Icon name="info" size={16} />
        <p>
          <strong>Portal access is automatic.</strong> Adding a vendor creates an active VENDOR membership for that
          wallet. Vendors only ever see invoices addressed to their own wallet.
        </p>
      </div>

      {addOpen && (
        <AddVendorModal
          orgId={orgId}
          countryCode={currentOrg!.countryCode}
          onClose={() => setAddOpen(false)}
          onDone={(vendor) => {
            setAddOpen(false);
            toast.success(`${vendor.legalName} added. Vendor portal access is ready.`);
            state.reload();
          }}
        />
      )}

      {editing && (
        <EditVendorModal
          orgId={orgId}
          vendor={editing}
          onClose={() => setEditing(null)}
          onDone={(vendor) => {
            setEditing(null);
            toast.success(`${vendor.legalName} updated.`);
            state.reload();
          }}
        />
      )}
    </>
  );
}
