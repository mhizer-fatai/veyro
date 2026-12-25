import { useMemo, useState, type FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { TAX_TEMPLATES } from "../lib/config";
import { bpsToPercentInput, formatBps, formatDate, isAddress, percentToBps, shortAddress } from "../lib/format";
import { useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Employee } from "../lib/types";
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

const DEFAULT_RATE: Record<string, string> = { NG_PAYE: "7.5", KE_PAYE: "10", GH_PAYE: "10", CONTRACTOR_0: "0" };

function templateLabel(code: string): string {
  return TAX_TEMPLATES.find((template) => template.code === code)?.label ?? code;
}

function AddEmployeeModal({
  orgId,
  countryCode,
  onClose,
  onDone,
}: {
  orgId: string;
  countryCode: string;
  onClose: () => void;
  onDone: (employee: Employee) => void;
}) {
  const [fullName, setFullName] = useState("");
  const [walletAddress, setWalletAddress] = useState("");
  const [email, setEmail] = useState("");
  const [department, setDepartment] = useState("");
  const [taxTemplateCode, setTaxTemplateCode] = useState("NG_PAYE");
  const [taxPercent, setTaxPercent] = useState("7.5");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (fullName.trim().length < 2) errors.name = "Enter the employee's full name.";
    if (!isAddress(walletAddress)) errors.wallet = "Enter a valid 0x wallet address.";
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = "Enter a valid email or leave it blank.";
    const bps = percentToBps(taxPercent);
    if (bps === null) errors.rate = "Enter a percentage between 0 and 100.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || bps === null) return;

    setBusy(true);
    setError(null);
    try {
      const created = await api.employees.create(orgId, {
        fullName: fullName.trim(),
        walletAddress: walletAddress.trim().toLowerCase(),
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(department.trim() ? { department: department.trim() } : {}),
        countryCode,
        taxTemplateCode,
        taxBps: bps,
      });
      onDone(created.employee);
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
      icon="userPlus"
      title="Add an employee"
      subtitle="Links a wallet to your payroll directory. The wallet gets an employee portal automatically — no invitation email needed."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="add-employee-form" loading={busy} icon="plus">
            Add employee
          </Button>
        </>
      }
    >
      <form id="add-employee-form" className="form-stack" onSubmit={submit} noValidate>
        <div className="form-grid form-grid--2">
          <FormField label="Full name" htmlFor="ae-name" required error={fieldErrors.name}>
            <Input
              id="ae-name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              placeholder="e.g. Ada Okafor"
              maxLength={120}
              invalid={Boolean(fieldErrors.name)}
              data-autofocus
            />
          </FormField>
          <FormField label="Email" htmlFor="ae-email" error={fieldErrors.email} hint="Optional">
            <Input
              id="ae-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="ada@company.ng"
              maxLength={200}
              invalid={Boolean(fieldErrors.email)}
            />
          </FormField>
        </div>
        <FormField
          label="Wallet address"
          htmlFor="ae-wallet"
          required
          error={fieldErrors.wallet}
          hint={`The employee signs in with this wallet. Country defaults to ${countryCode}.`}
        >
          <Input
            id="ae-wallet"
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
          <FormField label="Department" htmlFor="ae-dept" hint="Optional">
            <Input
              id="ae-dept"
              value={department}
              onChange={(event) => setDepartment(event.target.value)}
              placeholder="e.g. Finance"
              maxLength={80}
            />
          </FormField>
          <FormField label="Tax template" htmlFor="ae-template">
            <Select
              id="ae-template"
              value={taxTemplateCode}
              onChange={(event) => {
                setTaxTemplateCode(event.target.value);
                setTaxPercent(DEFAULT_RATE[event.target.value] ?? "0");
              }}
            >
              {TAX_TEMPLATES.map((template) => (
                <option key={template.code} value={template.code}>
                  {template.label}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <FormField
          label="Withholding rate (%)"
          htmlFor="ae-rate"
          required
          error={fieldErrors.rate}
          hint="Set this to match your payroll policy. It is applied homomorphically — the rate is public, the amounts are not."
        >
          <Input
            id="ae-rate"
            type="number"
            min={0}
            max={100}
            step="0.01"
            value={taxPercent}
            onChange={(event) => setTaxPercent(event.target.value)}
            invalid={Boolean(fieldErrors.rate)}
          />
        </FormField>
        {error && <AlertBanner tone="red">{error}</AlertBanner>}
      </form>
    </Modal>
  );
}

function EditEmployeeModal({
  orgId,
  employee,
  onClose,
  onDone,
}: {
  orgId: string;
  employee: Employee;
  onClose: () => void;
  onDone: (employee: Employee) => void;
}) {
  const [fullName, setFullName] = useState(employee.fullName);
  const [email, setEmail] = useState(employee.email ?? "");
  const [department, setDepartment] = useState(employee.department ?? "");
  const [taxTemplateCode, setTaxTemplateCode] = useState(employee.taxTemplateCode);
  const [taxPercent, setTaxPercent] = useState(bpsToPercentInput(employee.taxBps));
  const [status, setStatus] = useState(employee.status);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (fullName.trim().length < 2) errors.name = "Enter the employee's full name.";
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = "Enter a valid email or leave it blank.";
    const bps = percentToBps(taxPercent);
    if (bps === null) errors.rate = "Enter a percentage between 0 and 100.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || bps === null) return;

    setBusy(true);
    setError(null);
    try {
      const updated = await api.employees.update(orgId, employee.id, {
        fullName: fullName.trim(),
        email: email.trim() || null,
        department: department.trim() || null,
        taxTemplateCode,
        taxBps: bps,
        status,
      });
      onDone(updated.employee);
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
      title={`Edit ${employee.fullName}`}
      subtitle={`Wallet ${shortAddress(employee.walletAddress, 8, 6)} stays linked to this employee.`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="edit-employee-form" loading={busy}>
            Save changes
          </Button>
        </>
      }
    >
      <form id="edit-employee-form" className="form-stack" onSubmit={submit} noValidate>
        <div className="form-grid form-grid--2">
          <FormField label="Full name" htmlFor="ee-name" required error={fieldErrors.name}>
            <Input id="ee-name" value={fullName} onChange={(event) => setFullName(event.target.value)} maxLength={120} invalid={Boolean(fieldErrors.name)} />
          </FormField>
          <FormField label="Email" htmlFor="ee-email" error={fieldErrors.email}>
            <Input id="ee-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Optional" maxLength={200} invalid={Boolean(fieldErrors.email)} />
          </FormField>
        </div>
        <div className="form-grid form-grid--2">
          <FormField label="Department" htmlFor="ee-dept">
            <Input id="ee-dept" value={department} onChange={(event) => setDepartment(event.target.value)} placeholder="Optional" maxLength={80} />
          </FormField>
          <FormField label="Employment status" htmlFor="ee-status">
            <Select id="ee-status" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="TERMINATED">Terminated</option>
            </Select>
          </FormField>
        </div>
        <div className="form-grid form-grid--2">
          <FormField label="Tax template" htmlFor="ee-template">
            <Select
              id="ee-template"
              value={taxTemplateCode}
              onChange={(event) => {
                setTaxTemplateCode(event.target.value as Employee["taxTemplateCode"]);
                setTaxPercent(DEFAULT_RATE[event.target.value] ?? "0");
              }}
            >
              {TAX_TEMPLATES.map((template) => (
                <option key={template.code} value={template.code}>
                  {template.label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Withholding rate (%)" htmlFor="ee-rate" required error={fieldErrors.rate}>
            <Input id="ee-rate" type="number" min={0} max={100} step="0.01" value={taxPercent} onChange={(event) => setTaxPercent(event.target.value)} invalid={Boolean(fieldErrors.rate)} />
          </FormField>
        </div>
        <AlertBanner tone="info" icon="info">
          Changing status here affects future payroll runs only. Already executed payslips keep their own snapshot.
        </AlertBanner>
        {error && <AlertBanner tone="red">{error}</AlertBanner>}
      </form>
    </Modal>
  );
}

type StatusTab = "ALL" | "ACTIVE" | "INACTIVE" | "TERMINATED";

export function Employees() {
  useDocumentTitle("Employees");
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const role = currentOrg!.role;
  const canWrite = role === "OWNER" || role === "OPS_ADMIN";
  const toast = useToast();

  const [tab, setTab] = useState<StatusTab>("ALL");
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);

  const state = useLoad<Employee[]>(async () => {
    const response = await api.employees.list(orgId, { limit: 100 });
    return response.items;
  }, [orgId]);

  const employees = useMemo(() => state.data ?? [], [state.data]);
  const counts = useMemo(() => {
    const map: Record<StatusTab, number> = { ALL: employees.length, ACTIVE: 0, INACTIVE: 0, TERMINATED: 0 };
    for (const employee of employees) {
      if (employee.status === "ACTIVE") map.ACTIVE += 1;
      else if (employee.status === "INACTIVE") map.INACTIVE += 1;
      else if (employee.status === "TERMINATED") map.TERMINATED += 1;
    }
    return map;
  }, [employees]);

  const query = search.trim().toLowerCase();
  const filtered = employees.filter(
    (employee) =>
      (tab === "ALL" || employee.status === tab) &&
      (!query ||
        employee.fullName.toLowerCase().includes(query) ||
        employee.walletAddress.toLowerCase().includes(query) ||
        (employee.department ?? "").toLowerCase().includes(query) ||
        (employee.email ?? "").toLowerCase().includes(query)),
  );

  return (
    <>
      <PageHeader
        eyebrow="People"
        title="Employees"
        subtitle="Your payroll directory. Each wallet gets an employee portal automatically and can see only its own encrypted payslips."
        actions={
          <>
            <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
              Refresh
            </Button>
            {canWrite && (
              <Button variant="primary" icon="userPlus" onClick={() => setAddOpen(true)}>
                Add employee
              </Button>
            )}
          </>
        }
      />

      {state.loading && !state.data ? (
        <LoadingBlock label="Loading employees…" />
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
                { id: "TERMINATED", label: "Terminated", count: counts.TERMINATED },
              ]}
              active={tab}
              onChange={(id) => setTab(id as StatusTab)}
            />
            <div className="panel__filter">
              <div className="search-field">
                <Icon name="search" size={15} />
                <input
                  type="search"
                  className="search-field__input"
                  placeholder="Search name, wallet, department…"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label="Search employees"
                />
              </div>
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon="users"
              title={employees.length === 0 ? "No employees yet" : "No employees match your search"}
              description={
                employees.length === 0
                  ? "Add the people you pay. They'll be able to sign in with their wallet and view their own encrypted payslips after a run executes."
                  : "Try a different status or clear the search."
              }
              action={
                employees.length === 0 && canWrite ? (
                  <Button variant="secondary" size="sm" icon="userPlus" onClick={() => setAddOpen(true)}>
                    Add employee
                  </Button>
                ) : employees.length > 0 && (search || tab !== "ALL") ? (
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
                ) : !canWrite && employees.length === 0 ? (
                  <span className="muted">An owner or ops admin can add employees.</span>
                ) : undefined
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Department</th>
                    <th>Country</th>
                    <th>Tax template</th>
                    <th>Withheld</th>
                    <th>Status</th>
                    <th>Added</th>
                    {canWrite && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((employee) => {
                    const isMe = employee.walletAddress.toLowerCase() === (user?.walletAddress ?? "").toLowerCase();
                    return (
                      <tr key={employee.id}>
                        <td>
                          <div className="person-cell">
                            <span className="avatar avatar--mint">{employee.fullName.slice(0, 2).toUpperCase()}</span>
                            <div>
                              <div className="cell-strong">
                                {employee.fullName}
                                {isMe && <span className="you-tag">You</span>}
                              </div>
                              <div className="cell-sub mono" title={employee.walletAddress}>
                                {shortAddress(employee.walletAddress, 8, 6)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="cell-muted">{employee.department ?? <span className="muted">—</span>}</td>
                        <td className="cell-muted">{employee.countryCode}</td>
                        <td>{templateLabel(employee.taxTemplateCode)}</td>
                        <td className="nowrap">{formatBps(employee.taxBps)}</td>
                        <td>
                          <StatusPill status={employee.status} dot />
                        </td>
                        <td className="cell-muted nowrap">{formatDate(employee.createdAt)}</td>
                        {canWrite && (
                          <td className="cell-action">
                            <Button variant="ghost" size="sm" icon="edit" onClick={() => setEditing(employee)}>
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
          <strong>Portal access is automatic.</strong> Adding an employee creates an active WORKER membership for that
          wallet and links it to this directory — no invitation email, password or seed phrase required.
        </p>
      </div>

      {addOpen && (
        <AddEmployeeModal
          orgId={orgId}
          countryCode={currentOrg!.countryCode}
          onClose={() => setAddOpen(false)}
          onDone={(employee) => {
            setAddOpen(false);
            toast.success(`${employee.fullName} added. Portal access is ready for ${shortAddress(employee.walletAddress)}.`);
            state.reload();
          }}
        />
      )}

      {editing && (
        <EditEmployeeModal
          orgId={orgId}
          employee={editing}
          onClose={() => setEditing(null)}
          onDone={(employee) => {
            setEditing(null);
            toast.success(`${employee.fullName} updated.`);
            state.reload();
          }}
        />
      )}
    </>
  );
}
