import { useState, type FormEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { formatDate, isAddress, roleLabel, shortAddress } from "../lib/format";
import { useDocumentTitle, useLoad } from "../lib/hooks";
import { useSession } from "../state/SessionContext";
import type { Member } from "../lib/types";
import { Icon, type IconName } from "../components/Icon";
import { ConfirmModal, Modal, useToast } from "../components/Modal";
import {
  AlertBanner,
  Button,
  EmptyState,
  ErrorBlock,
  FormField,
  Input,
  LoadingBlock,
  PageHeader,
  RolePill,
  Select,
  StatusPill,
} from "../components/ui";

function hasAssignableRole(role: string): boolean {
  return role !== "OWNER" && role !== "APPROVER" && role !== "OPS_ADMIN";
}

const ASSIGNABLE_ROLES = [
  { value: "APPROVER", label: "Approver", hint: "Reviews payroll runs and invoices; records budget checks and certifies the 1-bit proof. Cannot approve own requests." },
  { value: "OPS_ADMIN", label: "Ops admin", hint: "Manages employees, vendors and creates/submits payroll runs and invoices. Only the creator can submit or cancel their own request." },
  { value: "OWNER", label: "Owner", hint: "Full control: manage members, approve auditors, change settings and approve requests they did not create." },
] as const;

const ROLE_GUIDE: Array<{ role: string; icon: IconName; body: string; access: string }> = [
  {
    role: "OWNER",
    icon: "key",
    body: "Owns the workspace. Only an owner can add or revoke members, approve auditors or change organization and contract settings.",
    access: "Full workspace + approvals",
  },
  {
    role: "APPROVER",
    icon: "shieldCheck",
    body: "The second pair of eyes. Approves or rejects requests they did not create, and records budget checks and certifications.",
    access: "Read all + decide approvals",
  },
  {
    role: "OPS_ADMIN",
    icon: "settings",
    body: "Runs the day-to-day finance operation: directories, encrypted drafts, submitting and cancelling requests they created.",
    access: "Directories + own requests",
  },
  {
    role: "WORKER",
    icon: "user",
    body: "Created automatically when a wallet is added to the employee directory. Sees only its own payslips and disclosures.",
    access: "Own payslips only",
  },
  {
    role: "VENDOR",
    icon: "building",
    body: "Created automatically when a wallet is added to the vendor directory. Sees only invoices addressed to that wallet.",
    access: "Own invoices only",
  },
  {
    role: "AUDITOR",
    icon: "eye",
    body: "External assurance approved by the owner. Sees only the runs and invoices explicitly granted to the auditor wallet, plus disclosures shared with it.",
    access: "Explicitly granted records",
  },
];

function AddMemberModal({
  orgId,
  onClose,
  onDone,
}: {
  orgId: string;
  onClose: () => void;
  onDone: (member: Member) => void;
}) {
  const [walletAddress, setWalletAddress] = useState("");
  const [role, setRole] = useState("APPROVER");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = ASSIGNABLE_ROLES.find((item) => item.value === role);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!isAddress(walletAddress)) errors.wallet = "Enter a valid 0x wallet address.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.orgs.addMember(orgId, { walletAddress: walletAddress.trim().toLowerCase(), role });
      onDone(result.member);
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
      title="Add a member"
      subtitle="Members sign in with their own wallet — there is nothing to email and no password to create. Employee, vendor and auditor access is managed from their own sections."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="add-member-form" loading={busy} icon="plus">
            Add member
          </Button>
        </>
      }
    >
      <form id="add-member-form" className="form-stack" onSubmit={submit} noValidate>
        <FormField
          label="Wallet address"
          htmlFor="am-wallet"
          required
          error={fieldErrors.wallet}
          hint="They must sign in with this exact wallet to see the workspace."
        >
          <Input
            id="am-wallet"
            className="mono input--mono"
            value={walletAddress}
            onChange={(event) => setWalletAddress(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            invalid={Boolean(fieldErrors.wallet)}
            data-autofocus
          />
        </FormField>
        <FormField label="Role" htmlFor="am-role" required hint={selected?.hint}>
          <Select id="am-role" value={role} onChange={(event) => setRole(event.target.value)}>
            {ASSIGNABLE_ROLES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </Select>
        </FormField>
        <AlertBanner tone="info" icon="info">
          Adding someone to the employee or vendor directory also creates a portal login for their wallet automatically —
          you don't need to add them here.
        </AlertBanner>
        {error && <AlertBanner tone="red">{error}</AlertBanner>}
      </form>
    </Modal>
  );
}

export function Team() {
  useDocumentTitle("Team & roles");
  const { currentOrg, user } = useSession();
  const orgId = currentOrg!.id;
  const role = currentOrg!.role;
  const isOwner = role === "OWNER";
  const toast = useToast();

  const [addOpen, setAddOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<Member | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const state = useLoad<Member[]>(async () => {
    const response = await api.orgs.listMembers(orgId);
    return response.members;
  }, [orgId]);

  const allMembers = state.data ?? [];
  // Directory entries create WORKER / VENDOR membership rows automatically; those people are managed
  // from Employees and Vendors, so the team table focuses on admin seats.
  const members = allMembers.filter((member) => member.role === "OWNER" || member.role === "APPROVER" || member.role === "OPS_ADMIN");
  const portalMembers = allMembers.filter((member) => member.role === "WORKER" || member.role === "VENDOR");
  const employeePortals = portalMembers.filter((member) => member.role === "WORKER").length;
  const vendorPortals = portalMembers.filter((member) => member.role === "VENDOR").length;

  const changeRole = async (member: Member, nextRole: string) => {
    if (nextRole === member.role) return;
    setBusyKey(`role-${member.userId}`);
    try {
      await api.orgs.updateMember(orgId, member.userId, { role: nextRole });
      toast.success(`${member.displayName ?? shortAddress(member.walletAddress)} is now ${roleLabel(nextRole)}.`);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const reactivate = async (member: Member) => {
    setBusyKey(`activate-${member.userId}`);
    try {
      await api.orgs.updateMember(orgId, member.userId, { status: "ACTIVE" });
      toast.success(`${member.displayName ?? shortAddress(member.walletAddress)} reactivated.`);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const revoke = async () => {
    if (!revokeTarget) return;
    setBusyKey("revoke");
    try {
      await api.orgs.revokeMember(orgId, revokeTarget.userId);
      toast.success("Member access revoked. Their wallet no longer sees this workspace as a member.");
      setRevokeTarget(null);
      state.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const activeOwners = members.filter((member) => member.role === "OWNER" && member.status === "ACTIVE").length;
  const targetIsLastOwner = revokeTarget
    ? revokeTarget.role === "OWNER" && revokeTarget.status === "ACTIVE" && activeOwners <= 1
    : false;

  return (
    <>
      <PageHeader
        eyebrow="People"
        title="Team & roles"
        subtitle="Who can see this workspace and what they can do. Only the owner manages members; directory contacts and approved auditors are added where they belong."
        actions={
          <>
            <Button variant="ghost" size="sm" icon="refresh" onClick={state.reload} loading={state.loading}>
              Refresh
            </Button>
            {isOwner && (
              <Button variant="primary" icon="userPlus" onClick={() => setAddOpen(true)}>
                Add member
              </Button>
            )}
          </>
        }
      />

      {!isOwner && (
        <AlertBanner tone="info" icon="info">
          <span>
            You're viewing the team as <strong>{roleLabel(role)}</strong>. Only an OWNER can add, re-role or revoke
            members.
          </span>
        </AlertBanner>
      )}

      {state.loading && !state.data ? (
        <LoadingBlock label="Loading team members…" />
      ) : state.error && !state.data ? (
        <ErrorBlock message={state.error} onRetry={state.reload} />
      ) : (
        <div className="panel panel--flush">
          {members.length === 0 ? (
            <EmptyState icon="users" title="No members yet" description="Add an approver or ops admin to share this workspace." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Added</th>
                    {isOwner && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => {
                    const isMe = member.userId === user?.id;
                    const busy = busyKey === `role-${member.userId}` || busyKey === `activate-${member.userId}`;
                    return (
                      <tr key={member.userId} className={member.status === "REVOKED" ? "is-dimmed" : ""}>
                        <td>
                          <div className="person-cell">
                            <span className={`avatar ${member.role === "OWNER" ? "avatar--navy" : "avatar--mint"}`}>
                              {(member.displayName ?? member.walletAddress.slice(2, 4)).slice(0, 2).toUpperCase()}
                            </span>
                            <div>
                              <div className="cell-strong">
                                {member.displayName ?? `Member ${shortAddress(member.walletAddress, 6, 4)}`}
                                {isMe && <span className="you-tag">You</span>}
                              </div>
                              <div className="cell-sub mono" title={member.walletAddress}>
                                {member.walletAddress}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          {isOwner && member.status !== "REVOKED" ? (
                            <Select
                              aria-label={`Role for ${member.walletAddress}`}
                              className="select--inline"
                              value={member.role}
                              disabled={busy || (isMe && member.role === "OWNER" && activeOwners <= 1)}
                              title={
                                isMe && member.role === "OWNER" && activeOwners <= 1
                                  ? "You're the last active owner — promote another owner before changing your role."
                                  : undefined
                              }
                              onChange={(event) => void changeRole(member, event.target.value)}
                            >
                              {(["OWNER", "APPROVER", "OPS_ADMIN"] as const).map((item) => (
                                <option key={item} value={item}>
                                  {roleLabel(item)}
                                </option>
                              ))}
                              {hasAssignableRole(member.role) && <option value={member.role}>{roleLabel(member.role)}</option>}
                            </Select>
                          ) : (
                            <RolePill role={member.role} />
                          )}
                        </td>
                        <td>
                          <StatusPill status={member.status} dot />
                        </td>
                        <td className="cell-muted nowrap">{formatDate(member.createdAt)}</td>
                        {isOwner && (
                          <td className="cell-action">
                            {member.status === "REVOKED" ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                icon="refresh"
                                loading={busyKey === `activate-${member.userId}`}
                                onClick={() => void reactivate(member)}
                              >
                                Reactivate
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                icon="ban"
                                onClick={() => setRevokeTarget(member)}
                              >
                                Revoke
                              </Button>
                            )}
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
          <strong>Portal memberships are automatic.</strong>{" "}
          {portalMembers.length === 0
            ? "Employees and vendors you add to the directories will get portal access with their wallet — no need to add them here."
            : `This workspace also has ${employeePortals} employee and ${vendorPortals} vendor portal ${
                portalMembers.length === 1 ? "member" : "members"
              } created from the directories.`}{" "}
          Manage them under{" "}
          <a className="text-link" href="#/employees">
            Employees
          </a>{" "}
          and{" "}
          <a className="text-link" href="#/vendors">
            Vendors
          </a>
          .
        </p>
      </div>

      <section className="section-block">
        <div className="section-head">
          <div>
            <h2 className="section-title">How roles work</h2>
            <p className="section-sub">Least privilege by default. Every role only sees what its job requires.</p>
          </div>
        </div>
        <div className="role-guide">
          {ROLE_GUIDE.map((item) => (
            <article key={item.role} className="role-guide__card">
              <div className="role-guide__head">
                <span className="role-guide__icon">
                  <Icon name={item.icon} size={17} />
                </span>
                <RolePill role={item.role} />
              </div>
              <p>{item.body}</p>
              <small>{item.access}</small>
            </article>
          ))}
        </div>
      </section>

      {addOpen && (
        <AddMemberModal
          orgId={orgId}
          onClose={() => setAddOpen(false)}
          onDone={(member) => {
            setAddOpen(false);
            toast.success(`${roleLabel(member.role)} added. They'll see this workspace the next time they sign in with that wallet.`);
            state.reload();
          }}
        />
      )}

      <ConfirmModal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => void revoke()}
        loading={busyKey === "revoke"}
        tone="danger"
        icon="ban"
        title="Revoke workspace access?"
        confirmLabel="Revoke member"
        description={
          targetIsLastOwner ? (
            <p>
              This is the last active owner. The server will refuse to revoke it — promote another member to OWNER
              first.
            </p>
          ) : (
            <p>
              <span className="mono">{revokeTarget?.walletAddress}</span> will lose member access to this workspace
              immediately. Directory entries and auditor approvals are managed separately.
            </p>
          )
        }
      />
    </>
  );
}
