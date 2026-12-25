import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { useConnection, useReadContracts } from "wagmi";
import { invoicePayAbi, payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID, INVOICES, VAULT } from "../lib/chain";
import { roleNames, useChange, useSignIn, useTeam, type Member, type Role } from "../lib/company";
import { parseWallet, shorten } from "../lib/payroll";
import { useCompanyRole } from "../lib/runs";
import { explain, useAction, useSend } from "../lib/tx";
import { Box, Button, dangerLook, field, FieldError, Group, More, Page, Problem, Title, Wallet, WalletMark } from "../ui";
import { WithCompany } from "../ui/Company";
import { walletProblem } from "./People";
import { ReadError } from "./Runs";

/** Payroll and invoices are two contracts, and each keeps its own list of who may create. */
const contracts = [{ address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID }, { address: INVOICES, abi: invoicePayAbi, chainId: CHAIN_ID }] as const;
const head = <Title>Team</Title>;

const jobs = [
  { role: "APPROVER", does: "Approves payroll and invoices before they are paid" },
  { role: "OPS_ADMIN", does: "Creates payroll and invoices, and keeps the lists" },
] as const satisfies { role: Role; does: string }[];

export function Team() {
  return <WithCompany frame={head}>{() => <List />}</WithCompany>;
}

function List() {
  const { address } = useConnection();
  const { isOwner } = useCompanyRole(address);
  const { login } = useSignIn();
  const team = useTeam();
  const list = team.data ?? [];
  // A maker also needs the contracts' permission. The chain says who has it.
  const makers = list.filter((m) => m.role === "OPS_ADMIN");
  const allowed = useReadContracts({ allowFailure: false, contracts: makers.flatMap((m) => contracts.map(({ address, chainId }) => ({ address, chainId, abi: payrollVaultAbi, functionName: "isOperator" as const, args: [m.walletAddress as Address] as const }))), query: { enabled: makers.length > 0 } });
  const permission = (m: Member) => { const at = makers.indexOf(m) * 2; return at < 0 ? undefined : allowed.data?.slice(at, at + 2); };
  return (
    <Page head={head} aside={isOwner ? <AddMember team={list} /> : <Box data-part="block" className="py-6"><p className="text-muted">Who runs payroll at your company. The owner can change this list.</p></Box>}>
      {team.error ? <ReadError error={team.error} retry={team.refetch} />
        : team.isPending ? <p className="text-muted" role="status">Reading your team</p>
        : <Group title={`${list.length} ${list.length === 1 ? "person" : "people"}`}><ul>{list.map((m) => {
          const row = <Row member={m} me={m.userId === login?.userId} />;
          return <li key={m.userId} className="border-t border-line first:border-0">{isOwner && m.role !== "OWNER" ? <Edit member={m} row={row} permission={permission(m)} /> : row}</li>;
        })}</ul></Group>}
    </Page>
  );
}

const Row = ({ member, me }: { member: Member; me: boolean }) => (
  <div className="flex min-h-18 min-w-0 flex-1 items-center gap-3">
    <WalletMark address={member.walletAddress} />
    <span className="min-w-0 flex-1"><span className="block font-semibold">{roleNames[member.role]}{me && ", you"}</span><span className="block text-sm text-muted">{shorten(member.walletAddress)}</span></span>
  </div>
);

/** Lets a wallet create payroll and invoices, or stops it. `now` is what the contracts allow already, so nobody signs for nothing. */
function useOperator() {
  const { run, step, error, busy } = useAction();
  const write = useSend();
  const set = (wallet: Address, on: boolean, now: readonly boolean[] = [!on, !on], after?: () => Promise<unknown>) =>
    run(async (s, confirm) => {
      const todo = contracts.filter((_, i) => now[i] !== on);
      let hash: Hex | undefined;
      for (const [i, { address, chainId }] of todo.entries()) {
        if (hash) await confirm(hash);
        s(todo.length > 1 ? `Confirm in your wallet, ${i + 1} of 2` : "Confirm in your wallet");
        hash = await write({ address, chainId, abi: payrollVaultAbi, functionName: "setOperator", args: [wallet, on] });
      }
      return hash!;
    }, after);
  return { set, step, error, busy };
}

function AddMember({ team }: { team: Member[] }) {
  const [wallet, setWallet] = useState("");
  const [role, setRole] = useState<(typeof jobs)[number]["role"]>("APPROVER");
  const [problem, setProblem] = useState<string | null>(null);
  const add = useChange<{ walletAddress: string; role: Role }>(async (send, path, member) => {
    // Everyone on the payroll is already a member, so they get the new role instead of a second entry.
    const { members } = await send<{ members: Member[] }>("GET", `${path}/members`);
    const known = members.find((m) => m.status === "ACTIVE" && m.walletAddress === member.walletAddress.toLowerCase());
    return known ? send("PATCH", `${path}/members/${known.userId}`, { role: member.role }) : send("POST", `${path}/members`, member);
  });
  const operator = useOperator();
  const busy = add.isPending || operator.busy;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseWallet(wallet);
    const wrong = !parsed ? walletProblem(wallet) : team.some((m) => m.walletAddress === parsed.toLowerCase()) ? "This wallet is already on your team" : null;
    setProblem(wrong);
    if (wrong || !parsed) return;
    try {
      await add.mutateAsync({ walletAddress: parsed, role });
    } catch {
      return; // shown through add.error
    }
    setWallet("");
    if (role === "OPS_ADMIN") await operator.set(parsed, true); // if this fails, the list offers it again
  };
  return (
    <Box data-part="block" className="py-6">
      <h2 className="text-xl">Add to your team</h2>
      <p className="mt-1.5 text-muted">Whoever makes a payroll or an invoice cannot approve it, so you need two people.</p>
      <form onSubmit={submit} noValidate className="mt-5">
        <fieldset disabled={busy}>
          <legend className="text-sm font-medium">What they do</legend>
          <div className="mt-1.5 grid gap-2">
            {jobs.map((job) => (
              <label key={job.role} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-field bg-white px-3.5 py-2.5 has-checked:border-brand has-checked:shadow-[inset_0_0_0_1px_var(--color-brand)]">
                <input type="radio" name="role" className="size-4.5 shrink-0 accent-brand" checked={role === job.role} onChange={() => setRole(job.role)} />
                <span><span className="block text-sm font-semibold">{roleNames[job.role]}</span><span className="block text-sm text-muted">{job.does}</span></span>
              </label>
            ))}
          </div>
          <label htmlFor="member" className="mt-4 block text-sm font-medium">Wallet address</label>
          <input id="member" className={`${field} mt-1`} value={wallet} autoComplete="off" spellCheck={false} aria-invalid={!!problem} aria-describedby={problem ? "member-error" : undefined} onChange={(e) => { setWallet(e.target.value); setProblem(null); }} />
          {problem && <FieldError id="member-error">{problem}</FieldError>}
          <Button type="submit" className="mt-4 h-12 w-full" disabled={busy}>{!busy && <Plus aria-hidden="true" />}{operator.step ?? (add.isPending ? "Saving" : "Add to team")}</Button>
          {role === "OPS_ADMIN" && <p className="mt-3 text-sm text-muted">Your wallet then asks twice: once for payroll, once for invoices.</p>}
        </fieldset>
      </form>
      {(add.error || operator.error) && <div className="mt-4"><Problem>{operator.error ?? explain(add.error)}</Problem></div>}
    </Box>
  );
}

function Edit({ member, row, permission }: { member: Member; row: ReactNode; permission?: readonly boolean[] }) {
  const wallet = member.walletAddress as Address;
  const lacksPermission = !!permission?.includes(false);
  const remove = useChange((send, path) => send("DELETE", `${path}/members/${member.userId}`));
  const operator = useOperator();
  const busy = remove.isPending || operator.busy;
  const takeOff = () => {
    if (!window.confirm(`Remove ${shorten(wallet)} from your team?`)) return;
    // The contract first: a wallet that can still create payroll must not drop off this list.
    if (member.role === "OPS_ADMIN" && permission?.includes(true) !== false) void operator.set(wallet, false, permission, () => remove.mutateAsync());
    else remove.mutate();
  };
  return (
    <details className="group" open={lacksPermission || undefined}>
      <summary className="flex list-none items-center gap-3 [&::-webkit-details-marker]:hidden">{row}<More /></summary>
      <div className="grid gap-3 border-t border-line pt-2 pb-3 text-sm">
        {lacksPermission && <div className="flex flex-wrap items-center justify-between gap-3 pt-1"><p className="text-muted">{permission?.[0] ? "They cannot create invoices yet." : permission?.[1] ? "They cannot create payroll yet." : "They cannot create payroll or invoices yet."}</p><Button kind="quiet" disabled={busy} onClick={() => operator.set(wallet, true, permission)}>{operator.step ?? "Allow"}</Button></div>}
        <div className="flex items-center justify-between gap-4"><span className="text-muted"><Wallet address={wallet} /></span><button type="button" className={dangerLook} disabled={busy} onClick={takeOff}><Trash2 aria-hidden="true" />{(!lacksPermission && operator.step) || "Remove from team"}</button></div>
        {(remove.error || operator.error) && <Problem>{operator.error ?? explain(remove.error)}</Problem>}
      </div>
    </details>
  );
}
