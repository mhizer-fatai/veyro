import { CircleAlert, CircleCheck, CircleDashed, Globe, KeyRound, LockOpen, Plus, Scale, Send } from "lucide-react";
import { useDecryptPublicValues, useDecryptValues } from "@zama-fhe/react-sdk";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { isHex, type Hex } from "viem";
import { useConnection } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID, VAULT } from "../lib/chain";
import { checkMath, formatAmount, formatRate, RUN, runSteps } from "../lib/payroll";
import { useCompanyRole, useFunds, useKnownName, useReadable, useRun } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain, useAction, useSend } from "../lib/tx";
import { Amount, Back, Box, Button, buttonLook, Countdown, Page, Problem, Statement, Title, Wallet, WalletMark } from "../ui";
import { readyPayment } from "../ui/art";
import { calm, useGo } from "../ui/motion";
import { useConnectWallet } from "../ui/Shell";

type RunData = NonNullable<ReturnType<typeof useRun>["run"]>;
type Slip = ReturnType<typeof useRun>["slips"][number];

export function Run() {
  const { id = "" } = useParams();
  return isHex(id) && id.length === 66 ? <LoadedRun key={id} id={id} /> : <Missing />;
}

function Missing() {
  return (
    <Page head={<Title>Payroll not found</Title>}>
      <p className="text-muted">This link does not match a run on BNB testnet.</p>
      <Link to="/" className="mt-6 inline-block font-semibold text-brand underline-offset-4 hover:underline">See all payroll</Link>
    </Page>
  );
}

function LoadedRun({ id }: { id: Hex }) {
  const { run, slips, missing, error, refetch } = useRun(id);
  const known = useKnownName(id);
  if (missing) return <Missing />;
  if (error) return <main className="grid justify-items-start gap-4 pt-4 sm:pt-2"><Problem>Could not read the network. {explain(error)}</Problem><Button kind="quiet" onClick={() => refetch()}>Try again</Button></main>;
  return <RunView id={id} name={run?.label ?? known ?? "Payroll"} run={run} slips={slips} />;
}

/** True for a moment after a payment goes through on this page. A run that was already paid stays quiet. */
function useJustPaid(status?: number) {
  const before = useRef(status);
  const [paid, setPaid] = useState(false);
  useEffect(() => {
    const now = before.current === RUN.CERTIFIED && status === RUN.EXECUTED;
    before.current = status;
    if (!now) return;
    setPaid(true);
    document.querySelector(".hero")?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  }, [status]);
  useEffect(() => {
    if (!paid) return;
    const timer = setTimeout(() => setPaid(false), 2450); // as long as Payment in art.tsx
    return () => clearTimeout(timer);
  }, [paid]);
  return paid;
}

/** The page stands right away with locked amounts, and fills in when the run arrives. */
function RunView({ id, name, run, slips }: { id: Hex; name: string; run?: RunData; slips: readonly Slip[] }) {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  const session = useSession();
  const wallet = useConnectWallet();
  const [params] = useSearchParams();
  const asked = params.get("view") === "private"; // links from Payslips open the private view
  const [view, setView] = useState<"public" | "private">(asked ? "private" : "public");
  const justPaid = useJustPaid(run?.status);

  // Only offer amounts to the company, its auditors and the person on the payslip.
  // A removed auditor keeps the runs already shared, so the chain decides, not the auditor list.
  const shared = useReadable(run ? [run.totalNet] : [], address);
  const seesAll = role.isOwner || role.isAuditor || shared.handles.length > 0;
  const mine = slips.filter((s) => seesAll || s.employee.toLowerCase() === address?.toLowerCase());
  const handles = [...mine.flatMap((s) => [s.gross, s.tax, s.net]), ...(run && seesAll ? [run.totalGross, run.totalTax, run.totalNet] : [])];
  const readable = useReadable(handles, address);
  const canRead = readable.handles.length > 0;
  const open = view === "private" && session.unlocked && canRead;
  const clear = useDecryptValues(readable.handles.map((encryptedValue) => ({ encryptedValue, contractAddress: VAULT })), { enabled: open, gcTime: 0, retry: 1 });
  const read = (handle?: Hex) => {
    const value = open && handle ? clear.data?.[handle] : undefined;
    return typeof value === "bigint" ? value : undefined;
  };

  // On their own payslip, people see their row only.
  const onlyMine = view === "private" && !seesAll && (run ? mine.length > 0 : asked);
  const rows: PersonRow[] = onlyMine && !run ? [{ employee: "", taxBps: 0 }] : (onlyMine ? mine : slips).map((s) => ({ ...s, gross: read(s.gross), tax: read(s.tax), net: read(s.net) }));
  const opened = rows.flatMap(({ gross, tax, net, taxBps }) => (gross !== undefined && tax !== undefined && net !== undefined ? [{ gross, tax, net, taxBps }] : []));
  const correct = checkMath(opened);
  const viewName = role.isOwner ? "Company view" : role.isAuditor || shared.handles.length > 0 ? "Auditor view" : mine.length > 0 ? "My payslip" : "Private view";

  const readyToPay = role.isOwner && run?.status === RUN.CERTIFIED; // the pay button unlocks too, so show one
  const paying = role.isOwner && (run?.status === RUN.CREATED || run?.status === RUN.CERTIFIED);
  useEffect(() => { if (readyToPay) readyPayment(); }, [readyToPay]);

  const head = <><Back to={onlyMine ? "/payslips" : "/"}>{onlyMine ? "Payslips" : "Payroll"}</Back><Title part="title">{name}</Title>{run ? <Steps run={run} /> : <p role="status" className="mt-2 text-sm text-muted">Reading this payroll from BNB testnet</p>}</>;
  const summary = (
    <>
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-soft p-1" role="group" aria-label="Who is looking">
        {(["public", "private"] as const).map((name) => (
          <button key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)} className={`flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold whitespace-nowrap transition-colors ${view === name ? "bg-white text-ink shadow-[0_1px_3px_rgb(23_19_15/0.14)]" : "text-muted hover:text-ink"}`}>
            {name === "public" ? <Globe className="size-4.5" aria-hidden="true" /> : <KeyRound className="size-4.5" aria-hidden="true" />}
            {name === "public" ? "Public view" : viewName}
          </button>
        ))}
      </div>
      <div className="mt-3">
        {onlyMine ? rows.map((s, i) => (
          <div key={i} className="not-first:mt-5"><Statement art="envelope" facts={[{ name: "Gross pay", value: <Amount value={s.gross} /> }, { name: run ? `Tax withheld, ${formatRate(s.taxBps)}` : "Tax withheld", value: <Less value={s.tax} /> }]} total="Net pay" value={s.net} /></div>
        )) : (
          <Statement art="envelope" facts={[{ name: "Gross pay", value: <Amount value={read(run?.totalGross)} /> }, { name: "Tax withheld", value: <Less value={read(run?.totalTax)} /> }]} total="Net pay" value={read(run?.totalNet)} news={justPaid ? "Payment sent" : undefined} />
        )}
      </div>
      {/* Under the card, so the card holds still and stays in view. Locked or open, this takes two lines. */}
      <div className="mt-4 grid min-h-12 content-start gap-2 text-sm text-muted">
        {opened.length > 0 && (correct === opened.length
          ? <p className="flex items-start gap-2 font-medium text-ink"><CircleCheck className="size-5 shrink-0 text-brand" aria-hidden="true" /><span>Gross equals net plus tax{onlyMine ? "" : opened.length === 1 ? " for this person" : ` for all ${opened.length} people`}.</span></p>
          : <Problem>The figures do not add up for {opened.length - correct} of {opened.length}.</Problem>)}
        {view === "public" ? (
          <p>What anyone can see on the blockchain. Amounts stay encrypted.</p>
        ) : !address ? (
          <div className="flex flex-wrap items-center gap-4">{wallet.hasWallet ? <><Button onClick={wallet.connect} disabled={wallet.isPending}>Connect wallet</Button><p>Connect the wallet the company paid or approved.</p></> : <p>Open this page in a browser with a crypto wallet to read amounts.</p>}</div>
        ) : !run || role.isLoading || shared.isLoading || (handles.length > 0 && readable.isLoading) ? (
          <p role="status">Checking what this wallet can read</p>
        ) : readable.error ? (
          <Problem>Could not check access. {explain(readable.error)}</Problem>
        ) : !canRead ? (
          <p>This wallet has no access to these amounts. {role.isAuditor ? "Ask the company to share this run with you." : "Only the company, its approved auditors and each paid person can read them."}</p>
        ) : !session.unlocked ? (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-4">{!readyToPay && <Button kind={paying ? "quiet" : "primary"} onClick={session.unlock} disabled={session.isUnlocking}>{session.isUnlocking ? "Sign in your wallet" : <><LockOpen aria-hidden="true" />Unlock amounts</>}</Button>}<p>Unlocking takes one free signature. Amounts lock again after 15 minutes.</p></div>
            {session.error && !readyToPay && <Problem>{explain(session.error)}</Problem>}
          </div>
        ) : clear.error ? (
          <div className="flex flex-wrap items-center gap-4"><Problem>Could not decrypt. {explain(clear.error)}</Problem><Button kind="quiet" onClick={() => clear.refetch()}>Try again</Button></div>
        ) : clear.isPending ? (
          <p role="status">Decrypting on this device</p>
        ) : (
          <p>Amounts lock again in <Countdown endsAt={session.endsAt} />. <button type="button" className="font-semibold text-brand underline-offset-4 hover:underline" onClick={session.lock}>Lock now</button></p>
        )}
      </div>
      {run && role.isOwner && <OwnerActions id={id} run={run} showAmounts={view === "private"} onUnlock={() => { setView("private"); session.unlock(); }} />}
    </>
  );

  return (
    <Page head={head} aside={summary}>
      {run && !onlyMine && <People rows={rows} />}
      {paying && <CancelRun id={id} />}
    </Page>
  );
}

const Less = ({ value }: { value?: bigint }) => <>{!!value && "− "}<Amount value={value} /></>;

function Steps({ run }: { run: RunData }) {
  return (
    <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {runSteps(run).map((s) => <li key={s.name} className={`flex items-center gap-1.5 font-medium whitespace-nowrap ${s.done ? "" : "text-muted"}`}>{s.done ? <CircleCheck className="size-4.5 text-brand" aria-hidden="true" /> : <CircleDashed className="size-4.5" aria-hidden="true" />}{s.name}{!s.done && <span className="sr-only">, not done</span>}</li>)}
    </ol>
  );
}

type PersonRow = { employee: string; taxBps: number; gross?: bigint; tax?: bigint; net?: bigint };

function People({ rows }: { rows: PersonRow[] }) {
  const count = `${rows.length} ${rows.length === 1 ? "person" : "people"}`;
  return (
    <>
      <h2 className="mb-3 text-lg sm:hidden">{count}</h2>
      <Box className="sm:py-2"><ul className="sm:hidden">
        {rows.map((s, i) => (
          <li key={i} className="flex min-h-18 items-center gap-3 border-b border-line py-2.5 last:border-0">
            <WalletMark address={s.employee} /><span className="min-w-0 flex-1"><span className="block font-medium"><Wallet address={s.employee} /></span><span className="block text-[0.8125rem] text-muted">{s.gross !== undefined && s.tax !== undefined ? `${formatAmount(s.gross)} less ${formatAmount(s.tax)} tax` : `${formatRate(s.taxBps)} tax`}</span></span>
            <span className="text-right text-base font-semibold"><Amount value={s.net} /></span>
          </li>
        ))}
      </ul>
      <table className="hidden w-full sm:table">
        <thead><tr className="h-11 text-sm text-muted">{[count, "Gross", "Tax rate", "Tax", "Net, cUSDC"].map((h, i) => <th key={h} scope="col" className={`font-medium ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((s, i) => (
            <tr key={i} className="h-17 border-t border-line text-right"><td className="text-left"><span className="flex items-center gap-3 font-medium"><WalletMark address={s.employee} /><Wallet address={s.employee} /></span></td><td><Amount value={s.gross} /></td><td className="num">{formatRate(s.taxBps)}</td><td><Amount value={s.tax} /></td><td className="font-semibold"><Amount value={s.net} /></td></tr>
          ))}
        </tbody>
      </table></Box>
    </>
  );
}

/** The company's next step for this run. One at a time, in the order the contract requires. */
function OwnerActions({ id, run, showAmounts, onUnlock }: { id: Hex; run: RunData; showAmounts: boolean; onUnlock: () => void }) {
  const { run: act, step, error, busy } = useAction();
  const write = useSend();
  const { link } = useGo();
  const { mutateAsync: decryptPublic } = useDecryptPublicValues();
  const call = { address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID } as const;

  const request = () => act((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "requestBudgetCheck", args: [id] }); });
  const certify = () => act(async (s) => {
    s("Getting the answer");
    const { clearValues, decryptionProof } = await decryptPublic([run.withinBudget]);
    const passed = clearValues[run.withinBudget];
    if (passed === undefined) throw new Error("The network has not returned an answer yet. Try again in a moment.");
    s("Confirm in your wallet");
    return write({ ...call, functionName: "certifyBudget", args: [id, Boolean(passed), decryptionProof] });
  });
  const pay = () => act((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "executePayrollRun", args: [id] }); });

  const { address } = useConnection();
  const session = useSession();
  const ready = run.status === RUN.CERTIFIED;
  const funds = useFunds(ready ? address : undefined, session.unlocked, ready ? run.totalNet : undefined);
  const { left, needed } = funds;

  if (run.status !== RUN.CREATED && !ready) return null;

  // The token pays zero without an error when payroll is short, so check the money before offering to pay.
  const payTitle = `Pay ${run.payslipCount} ${Number(run.payslipCount) === 1 ? "person" : "people"}`;
  const payStep = (): NextStep => {
    if (!session.unlocked) return { title: session.isUnlocking ? "Sign in your wallet" : "Unlock to pay", icon: <LockOpen aria-hidden="true" />, note: "Veyro checks that payroll holds enough before you pay. If it is short, people receive nothing and the chain does not say so.", go: onUnlock, wait: session.isUnlocking };
    if (funds.error) return { title: "Try again", note: "Could not check payroll funds. Nothing was sent.", go: funds.refetch };
    if (left === undefined || needed === undefined) return { title: "Checking funds", note: "Adding up what payroll holds.", wait: true };
    // Public view never prints an amount, not even for the owner.
    const sums = showAmounts ? `Payroll holds ${formatAmount(left)}. This run needs ${formatAmount(needed)}.` : "";
    if (left >= needed) return { title: payTitle, icon: <Send aria-hidden="true" />, note: `${sums || "Payroll holds enough for this run."} This sends net pay to everyone in one transaction.`, go: pay };
    const lead = showAmounts ? `Short by ${formatAmount(needed - left)} cUSDC` : "Payroll is short for this run";
    if (funds.hiddenDeposits === 0) return { lead, note: `${sums} Add funds before you pay.`, addFunds: true };
    return { lead, title: payTitle, note: `${sums} Another wallet also added funds that you cannot read. Pay only if you know they cover the rest.`, go: () => window.confirm("Pay without a full funds check? If payroll is short, people receive nothing.") && pay(), addFunds: true };
  };
  const next: NextStep = ready ? payStep()
    : run.budgetCertified ? { note: "This run is over the budget cap. Cancel it and create a smaller one." }
    : run.budgetCheckRequested ? { title: "Publish the answer", note: "Fetches the yes or no from the network and records it on chain.", go: certify }
    : { title: "Check budget", icon: <Scale aria-hidden="true" />, note: "Compares the encrypted total with your encrypted cap. The public sees only yes or no.", go: request };
  const problem = error ?? (ready && session.error ? explain(session.error) : null) ?? (ready && session.unlocked && funds.error ? explain(funds.error) : null);

  return (
    <section className="mt-6" aria-label="Next step">
      {next.lead && <p className="mb-1 flex items-center gap-2 font-semibold"><CircleAlert className="size-5 text-brand" aria-hidden="true" />{next.lead}</p>}
      <p className="text-sm text-muted">{next.note} {next.addFunds && next.title && <Link to="/funds" onClick={link("/funds", "match")} className="font-semibold text-brand underline-offset-4 hover:underline">Add funds</Link>}</p>
      {problem && <div className="mt-3"><Problem>{problem}</Problem></div>}
      {(next.title || next.addFunds) && (
        <div className="next-step mt-4">
          {next.title ? <Button className="h-12 w-full" onClick={next.go} disabled={busy || next.wait}>{!busy && !next.wait && next.icon}{step ?? next.title}</Button>
            : <Link to="/funds" onClick={link("/funds", "match")} className={`${buttonLook()} h-12 w-full`}><Plus aria-hidden="true" />Add funds</Link>}
        </div>
      )}
    </section>
  );
}

type NextStep = { lead?: string; title?: string; icon?: ReactNode; note: string; go?: () => unknown; wait?: boolean; addFunds?: boolean };

/** Kept apart from the pay button, under the people it affects. */
function CancelRun({ id }: { id: Hex }) {
  const { run: act, step, error, busy } = useAction();
  const write = useSend();
  const cancel = () => window.confirm("Cancel this payroll? You cannot undo this.") && act((s) => { s("Confirm in your wallet"); return write({ address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID, functionName: "cancelRun", args: [id] }); });
  return (
    <div className="mt-4">
      <button type="button" className="h-11 text-sm font-medium text-muted underline underline-offset-4 hover:text-ink disabled:opacity-55" onClick={cancel} disabled={busy}>{step ?? "Cancel payroll"}</button>
      {error && <Problem>{error}</Problem>}
    </div>
  );
}
