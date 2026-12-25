import { Check, Plus, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { Address, Hex } from "viem";
import { useConnection } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { addressUrl, CHAIN_ID, VAULT } from "../lib/chain";
import { parseWallet, shorten } from "../lib/payroll";
import { useAuditors, useCompanyRole, type Auditor, type RunListItem } from "../lib/runs";
import { useAction, useSend } from "../lib/tx";
import { Box, Button, field, FieldError, Page, Problem, Title, Wallet, WalletMark } from "../ui";
import { Empty, ReadError, RunList } from "./Runs";

const call = { address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID } as const;
const count = (n: number) => (n === 1 ? "1 payroll" : `${n} payrolls`);

export function Auditors() {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  const data = useAuditors();
  const me = data.auditors.find((a) => a.address.toLowerCase() === address?.toLowerCase());
  return (
    data.error ? <Page head={head}><ReadError error={data.error} retry={data.refetch} /></Page>
      : data.isLoading || role.isLoading ? <Page head={head}><p className="text-muted" role="status">Reading auditors from BNB testnet</p></Page>
      : role.isOwner && address ? <Manage owner={address} auditors={data.auditors} runs={data.runs} />
      : <Page head={head}>{me ? <SharedWithMe me={me} runs={data.runs} /> : <PublicList auditors={data.auditors} />}</Page>
  );
}

const head = <Title>Auditors</Title>;

function SharedWithMe({ me, runs }: { me: Auditor; runs: RunListItem[] }) {
  const mine = runs.filter((run) => me.canRead.has(run.id));
  if (mine.length === 0) return <Empty art="ledger" title="Nothing shared with you yet">The company approved this wallet. Ask it to share the payroll you need to check.</Empty>;
  return <><p className="mb-6 max-w-lg text-muted">The company shared these with you. Open one to read the amounts and check the tax.</p><RunList runs={mine} query="?view=private" /></>;
}

function PublicList({ auditors }: { auditors: Auditor[] }) {
  if (auditors.length === 0) return <Empty art="ledger" title="No auditors yet">An auditor can read the payrolls a company shares with them. Everyone else sees only that the payroll happened.</Empty>;
  return (
    <>
      <p className="mb-6 max-w-lg text-muted">Wallets the company trusts to read payroll. The list is public. The amounts are not.</p>
      <Box className="py-1.5"><ul>{auditors.map((a) => <li key={a.address} className="flex min-h-18 items-center gap-3 border-t border-line first:border-0"><WalletMark address={a.address} /><span className="flex-1 font-medium"><Wallet address={a.address} /></span><span className="text-right text-sm whitespace-nowrap text-muted">{summary(a)}</span></li>)}</ul></Box>
    </>
  );
}

const summary = (a: Auditor) => (!a.approved ? `Removed, keeps ${count(a.canRead.size)}` : a.canRead.size ? `Can read ${count(a.canRead.size)}` : "Nothing shared");

function Manage({ owner, auditors, runs }: { owner: Address; auditors: Auditor[]; runs: RunListItem[] }) {
  const [wallet, setWallet] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const write = useSend();
  const { run: act, step, error, busy } = useAction();

  const setAuditor = (auditor: Address, approved: boolean) =>
    act((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "setAuditor", args: [auditor, approved] }); });

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseWallet(wallet);
    const problem = !parsed ? (wallet.trim().length === 42 ? "Check this address for a typo" : "Enter a wallet address")
      : parsed.toLowerCase() === owner.toLowerCase() ? "This is your own wallet. It already reads everything"
      : /^0x0+$/.test(parsed) ? "Enter a real wallet address"
      : auditors.some((a) => a.approved && a.address === parsed) ? "This wallet is already an auditor" : null;
    setInvalid(problem);
    if (problem || !parsed) return;
    setTarget("add");
    if (await setAuditor(parsed, true)) setWallet("");
  };
  const share = (auditor: Address, id: Hex) => {
    setTarget(auditor + id);
    void act((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "grantAuditorAccess", args: [id, auditor] }); });
  };
  const remove = (a: Auditor) => {
    const kept = a.canRead.size ? ` They can still read ${count(a.canRead.size)} you already shared.` : "";
    if (!window.confirm(`Remove ${shorten(a.address)} as auditor?${kept}`)) return;
    setTarget(a.address);
    void setAuditor(a.address, false);
  };
  const label = (key: string, idle: string) => (target === key && step ? step : idle);

  return (
    <Page head={head} aside={
      <Box className="py-6">
      <h2 className="flex items-center gap-2.5 text-xl"><ShieldCheck className="size-5.5 text-brand" aria-hidden="true" />Approve an auditor</h2>
      <p className="mt-1.5 text-muted">Add their wallet, then share the payrolls they need. They read everyone's pay and tax in it, plus your running tax total. You cannot take back a payroll once shared.</p>
      <form onSubmit={add} noValidate className="mt-6">
        <label htmlFor="auditor" className="text-sm font-medium">Auditor wallet address</label>
        <div className="mt-1.5 flex flex-col gap-3 sm:flex-row lg:flex-col">
          <input id="auditor" className={field} value={wallet} autoComplete="off" spellCheck={false} disabled={busy} aria-invalid={!!invalid} aria-describedby={invalid ? "auditor-error" : undefined} onChange={(e) => { setWallet(e.target.value); setInvalid(null); }} />
          <Button type="submit" className="h-12" disabled={busy}>{!busy && <Plus aria-hidden="true" />}{label("add", "Approve auditor")}</Button>
        </div>
        {invalid && <FieldError id="auditor-error">{invalid}</FieldError>}
      </form>
      {error && <div className="mt-4"><Problem>{error}</Problem></div>}
      </Box>
    }>
      {auditors.length > 0 && (
        <Box className="py-1.5">
          <ul>
            {auditors.map((a) => (
              <li key={a.address} className="border-t border-line first:border-0">
                <details className="group" open={auditors.length === 1 || undefined}>
                  <summary className="flex min-h-18 list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
                    <WalletMark address={a.address} /><span className="min-w-0 flex-1 sm:flex sm:items-center sm:justify-between sm:gap-4"><span className="block font-semibold">{shorten(a.address)}</span><span className="block text-sm text-muted">{summary(a)}</span></span>
                    <svg viewBox="0 0 16 16" className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
                  </summary>
                  <div className="pb-4">
                    {runs.length === 0 && <p className="border-t border-line py-4 text-muted">Create a payroll first, then share it here.</p>}
                    {runs.filter((run) => a.approved || a.canRead.has(run.id)).map((run) => (
                      <div key={run.id} className="flex min-h-14 items-center justify-between gap-4 border-t border-line py-1.5">
                        <span className="min-w-0 truncate">{run.label}</span>
                        {a.canRead.has(run.id) ? <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium"><Check className="size-4.5 text-brand" aria-hidden="true" />Shared</span>
                          : <Button kind="quiet" className="shrink-0" disabled={busy} aria-label={`Share ${run.label} with ${shorten(a.address)}`} onClick={() => share(a.address, run.id)}>{label(a.address + run.id, "Share")}</Button>}
                      </div>
                    ))}
                    <div className="flex min-h-14 items-center justify-between gap-4 border-t border-line pt-2 text-sm">
                      <a className="text-muted underline underline-offset-4 hover:text-ink" href={addressUrl(a.address)} target="_blank" rel="noreferrer">View on explorer</a>
                      {a.approved && <button type="button" className="h-11 text-muted underline underline-offset-4 hover:text-ink disabled:opacity-55" disabled={busy} onClick={() => remove(a)}>{label(a.address, "Remove auditor")}</button>}
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </Box>
      )}
    </Page>
  );
}
