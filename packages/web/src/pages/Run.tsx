import { useDecryptPublicValues, useDecryptValues } from "@zama-fhe/react-sdk";
import { useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { isHex, type Hex } from "viem";
import { useConnection } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID, VAULT } from "../lib/chain";
import { budgetAnswer, checkMath, formatAmount, formatRate, RUN, runStatus, shorten } from "../lib/payroll";
import { useCompanyRole, useFunds, useReadable, useRun } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain, useAction, useSend } from "../lib/tx";
import { Amount, Button, Countdown, Line, Problem, Sheet, Status, Title, Wallet } from "../ui";
import { useConnectWallet } from "../ui/Shell";

type RunData = NonNullable<ReturnType<typeof useRun>["run"]>;
type Slip = ReturnType<typeof useRun>["slips"][number];

export function Run() {
  const { id = "" } = useParams();
  return isHex(id) && id.length === 66 ? <LoadedRun key={id} id={id} /> : <Missing />;
}

function Missing() {
  return (
    <main className="pt-4 sm:pt-8">
      <Title>Payroll not found</Title>
      <p className="mt-3 text-muted">This link does not match a run on BNB testnet.</p>
      <Link to="/" className="mt-6 inline-block font-semibold text-brand underline-offset-4 hover:underline">See all payroll</Link>
    </main>
  );
}

function LoadedRun({ id }: { id: Hex }) {
  const { run, slips, missing, isPending, error, refetch } = useRun(id);
  if (missing) return <Missing />;
  if (error) return <main className="grid justify-items-start gap-4 pt-4 sm:pt-8"><Problem>Could not read the network. {explain(error)}</Problem><Button kind="quiet" onClick={() => refetch()}>Try again</Button></main>;
  if (isPending || !run) return <p role="status" className="pt-4 sm:pt-8 text-muted">Reading this payroll from BNB testnet</p>;
  return <RunView id={id} run={run} slips={slips} />;
}

function RunView({ id, run, slips }: { id: Hex; run: RunData; slips: readonly Slip[] }) {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  const session = useSession();
  const wallet = useConnectWallet();
  const [params] = useSearchParams();
  const [view, setView] = useState<"public" | "private">(params.get("view") === "private" ? "private" : "public");

  // Only offer amounts to the company, its auditors and the person on the payslip.
  // A removed auditor keeps the runs already shared, so the chain decides, not the auditor list.
  const shared = useReadable([run.totalNet], address);
  const seesAll = role.isOwner || role.isAuditor || shared.handles.length > 0;
  const mine = slips.filter((s) => seesAll || s.employee.toLowerCase() === address?.toLowerCase());
  const handles = [...mine.flatMap((s) => [s.gross, s.tax, s.net]), ...(seesAll ? [run.totalGross, run.totalTax, run.totalNet] : [])];
  const readable = useReadable(handles, address);
  const canRead = readable.handles.length > 0;
  const open = view === "private" && session.unlocked && canRead;
  const clear = useDecryptValues(readable.handles.map((encryptedValue) => ({ encryptedValue, contractAddress: VAULT })), { enabled: open, gcTime: 0, retry: 1 });
  const read = (handle: Hex) => {
    const value = open ? clear.data?.[handle] : undefined;
    return typeof value === "bigint" ? value : undefined;
  };

  // On their own payslip, people see their row only.
  const onlyMine = view === "private" && !seesAll && mine.length > 0;
  const rows = (onlyMine ? mine : slips).map((s) => ({ ...s, gross: read(s.gross), tax: read(s.tax), net: read(s.net) }));
  const opened = rows.flatMap(({ gross, tax, net, taxBps }) => (gross !== undefined && tax !== undefined && net !== undefined ? [{ gross, tax, net, taxBps }] : []));
  const correct = checkMath(opened);
  const math = opened.length === 0 ? "Hidden" : correct === opened.length ? "Yes" : `No, ${opened.length - correct} wrong`;
  const viewName = role.isOwner ? "Company view" : role.isAuditor || shared.handles.length > 0 ? "Auditor view" : mine.length > 0 ? "My payslip" : "Private view";

  return (
    <main className="pt-4 sm:pt-8">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <Title>{run.label}</Title>
        <div className="flex rounded-2xl border border-line bg-white p-1" role="group" aria-label="Who is looking">
          {(["public", "private"] as const).map((name) => (
            <button key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)} className={`h-10 flex-1 rounded-xl px-4 text-sm font-medium whitespace-nowrap transition-colors ${view === name ? "bg-ink text-white" : "text-muted hover:text-ink"}`}>
              {name === "public" ? "Public view" : viewName}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 min-h-11 text-muted">
        {view === "public" ? (
          <p>What anyone can see on the blockchain. Amounts stay encrypted.</p>
        ) : !address ? (
          <div className="flex flex-wrap items-center gap-4">{wallet.hasWallet ? <><Button onClick={wallet.connect} disabled={wallet.isPending}>Connect wallet</Button><p>Connect the wallet the company paid or approved.</p></> : <p>Open this page in a browser with a crypto wallet to read amounts.</p>}</div>
        ) : role.isLoading || shared.isLoading || (handles.length > 0 && readable.isLoading) ? (
          <p role="status">Checking what this wallet can read</p>
        ) : readable.error ? (
          <Problem>Could not check access. {explain(readable.error)}</Problem>
        ) : !canRead ? (
          <p>This wallet has no access to these amounts. {role.isAuditor ? "Ask the company to share this run with you." : "Only the company, its approved auditors and each paid person can read them."}</p>
        ) : !session.unlocked ? (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-4"><Button onClick={session.unlock} disabled={session.isUnlocking}>{session.isUnlocking ? "Sign in your wallet" : "Unlock amounts"}</Button><p>One free signature. Amounts lock again after 15 minutes.</p></div>
            {session.error && <Problem>{explain(session.error)}</Problem>}
          </div>
        ) : clear.error ? (
          <div className="flex flex-wrap items-center gap-4"><Problem>Could not decrypt. {explain(clear.error)}</Problem><Button kind="quiet" onClick={() => clear.refetch()}>Try again</Button></div>
        ) : clear.isPending ? (
          <p role="status">Decrypting on this device</p>
        ) : (
          <p>Amounts lock again in <Countdown endsAt={session.endsAt} />. <button type="button" className="font-semibold text-brand underline-offset-4 hover:underline" onClick={session.lock}>Lock now</button></p>
        )}
      </div>

      {onlyMine ? (
        rows.map((s, i) => (
          <Slip key={i} net={s.net} gross={s.gross} tax={s.tax} rate={s.taxBps} status={runStatus(run)}>
            <Line name="Gross equals net plus tax">{math}</Line>
          </Slip>
        ))
      ) : (
        <>
          <Slip total net={read(run.totalNet)} gross={read(run.totalGross)} tax={read(run.totalTax)} status={runStatus(run)}>
            <Line name="Within budget">{budgetAnswer(run)}</Line>
            <Line name="Gross equals net plus tax">{math}</Line>
          </Slip>

          <h2 className="mt-9 text-xl">{slips.length} {slips.length === 1 ? "person" : "people"}</h2>
          <table className="mt-3 hidden w-full sm:table">
            <thead><tr className="text-sm text-muted">{["Wallet", "Tax rate", "Gross", "Tax", "Net, cUSDC"].map((h, i) => <th key={h} scope="col" className={`pb-2.5 font-medium ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((s, i) => (
                <tr key={i} className="h-13 border-t border-line text-right"><td className="text-left"><Wallet address={s.employee} /></td><td className="num">{formatRate(s.taxBps)}</td><td><Amount value={s.gross} /></td><td><Amount value={s.tax} /></td><td className="font-semibold"><Amount value={s.net} /></td></tr>
              ))}
            </tbody>
          </table>
          <ul className="mt-2 sm:hidden">{rows.map((s, i) => <Person key={i} slip={s} />)}</ul>
        </>
      )}

      {role.isOwner && <OwnerActions id={id} run={run} />}
    </main>
  );
}

/** The payslip: the one figure people came for, then what makes it up. */
function Slip({ total, net, gross, tax, rate, status, children }: { total?: boolean; net?: bigint; gross?: bigint; tax?: bigint; rate?: number; status: string; children: ReactNode }) {
  return (
    <Sheet className="mt-5 pt-5 pb-1.5 sm:pt-7">
      <div className="flex items-center justify-between gap-4"><p className="text-muted">{total ? "Total net pay" : "Net pay"}</p><p className="font-medium"><Status>{status}</Status></p></div>
      <p className="mt-2 mb-5 flex flex-wrap items-baseline gap-x-2.5 text-[2.5rem] leading-tight font-semibold tracking-tight sm:mb-6 sm:text-5xl"><Amount value={net} /><span className="text-base font-normal tracking-normal text-muted">cUSDC</span></p>
      <dl>
        <Line name="Gross"><Amount value={gross} /></Line>
        <Line name="Tax"><Amount value={tax} /></Line>
        {rate !== undefined && <Line name="Tax rate"><span className="num">{formatRate(rate)}</span></Line>}
        {children}
      </dl>
    </Sheet>
  );
}

/** One person on a phone. The row shows net pay. A tap opens the rest. */
function Person({ slip }: { slip: { employee: string; taxBps: number; gross?: bigint; tax?: bigint; net?: bigint } }) {
  return (
    <li className="border-b border-line last:border-0">
      <details className="group">
        <summary className="flex min-h-15 list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
          <span className="num flex-1">{shorten(slip.employee)}</span>
          <span className="font-semibold"><Amount value={slip.net} /></span>
          <svg viewBox="0 0 16 16" className="size-4 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
        </summary>
        <dl className="pb-2">
          <Line name="Gross"><Amount value={slip.gross} /></Line>
          <Line name="Tax"><Amount value={slip.tax} /></Line>
          <Line name="Tax rate"><span className="num">{formatRate(slip.taxBps)}</span></Line>
          <Line name="Wallet"><Wallet address={slip.employee} /></Line>
        </dl>
      </details>
    </li>
  );
}

/** The company's next step for this run. One at a time, in the order the contract requires. */
function OwnerActions({ id, run }: { id: Hex; run: RunData }) {
  const { run: act, step, error, busy } = useAction();
  const write = useSend();
  const { mutateAsync: decryptPublic } = useDecryptPublicValues();
  const call = { address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID } as const;

  const request = () => act((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "requestBudgetCheck", args: [id] }); });
  const certify = () => act(async (s) => {
    s("Getting the yes or no answer");
    const { clearValues, decryptionProof } = await decryptPublic([run.withinBudget]);
    const passed = clearValues[run.withinBudget];
    if (passed === undefined) throw new Error("The network has not returned an answer yet. Try again in a moment.");
    s("Confirm in your wallet");
    return write({ ...call, functionName: "certifyBudget", args: [id, Boolean(passed), decryptionProof] });
  });
  const pay = () => act((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "executePayrollRun", args: [id] }); });
  const cancel = () => window.confirm("Cancel this payroll? You cannot undo this.") && act((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "cancelRun", args: [id] }); });

  const { address } = useConnection();
  const session = useSession();
  const ready = run.status === RUN.CERTIFIED;
  const funds = useFunds(ready ? address : undefined, session.unlocked, ready ? run.totalNet : undefined);
  const { left, needed } = funds;

  if (run.status !== RUN.CREATED && !ready) return null;

  // The token pays zero without an error when payroll is short, so check the money before offering to pay.
  const payStep = (): NextStep => {
    if (!session.unlocked) return { title: session.isUnlocking ? "Sign in your wallet" : "Unlock and check funds", note: "Veyro checks that payroll holds enough before you pay. If it is short, people receive nothing and the chain does not say so.", go: session.unlock, wait: session.isUnlocking };
    if (funds.error) return { title: "Try again", note: "Could not check payroll funds. Nothing was sent.", go: funds.refetch };
    if (left === undefined || needed === undefined) return { title: "Checking funds", note: "Adding up what payroll holds.", wait: true };
    const sums = `Payroll holds ${formatAmount(left)} cUSDC. This run needs ${formatAmount(needed)}.`;
    if (left >= needed) return { title: "Approve and pay", note: `${sums} This sends net pay to everyone in one transaction.`, go: pay };
    if (funds.hiddenDeposits === 0) return { note: `${sums} Add funds before you pay.`, addFunds: true };
    return { title: "Approve and pay", note: `${sums} Another wallet also added funds that you cannot read. Pay only if you know they cover the rest.`, go: () => window.confirm("Pay without a full funds check? If payroll is short, people receive nothing.") && pay(), addFunds: true };
  };
  const next: NextStep = ready ? payStep()
    : run.budgetCertified ? { note: "This run is over the budget cap. Cancel it and create a smaller one." }
    : run.budgetCheckRequested ? { title: "Publish the answer", note: "Fetches the yes or no from the network and records it on chain.", go: certify }
    : { title: "Check budget", note: "Compares the encrypted total with your encrypted cap. The public sees only yes or no.", go: request };
  const problem = error ?? (ready && session.error ? explain(session.error) : null) ?? (ready && session.unlocked && funds.error ? explain(funds.error) : null);

  return (
    <section className="mt-9" aria-label="Next step">
      <p className="max-w-xl text-muted">{next.note}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {next.title && <Button onClick={next.go} disabled={busy || next.wait}>{step ?? next.title}</Button>}
        {next.addFunds && <Link to="/funds" className={`inline-flex h-11 items-center rounded-xl px-4.5 text-sm font-semibold ${next.title ? "border border-line bg-white hover:bg-warm" : "bg-brand text-white hover:bg-brand-dark"}`}>Add funds</Link>}
        <Button kind="quiet" onClick={cancel} disabled={busy}>Cancel payroll</Button>
      </div>
      {problem && <div className="mt-4"><Problem>{problem}</Problem></div>}
    </section>
  );
}

type NextStep = { title?: string; note: string; go?: () => unknown; wait?: boolean; addFunds?: boolean };
