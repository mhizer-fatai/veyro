import { ArrowUpRight, Check, CircleAlert, Globe, KeyRound, LockOpen, Plus, Scale, Send, UserCheck, UserPlus } from "lucide-react";
import { useDecryptPublicValues, useDecryptValues } from "@zama-fhe/react-sdk";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { isHex, type Hex } from "viem";
import { useConnection } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { hasServer } from "../lib/api";
import { CHAIN_ID, VAULT } from "../lib/chain";
import { useAddRecord, useAskApproval, useCompany, useDecide, useNames, useRecord, useSignIn, type Company } from "../lib/company";
import { txUrl } from "../lib/links";
import { checkMath, formatAmount, formatRate, RUN, runSteps, type Approval, type RunState } from "../lib/payroll";
import { approvalOf } from "../lib/records";
import { useCompanyRole, useFunds, useKnownRun, useReadable, useRun, useRunTxs, type RunTxs } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain, useAction, useSend } from "../lib/tx";
import { Amount, Back, Box, Button, buttonLook, Countdown, Page, Problem, Statement, Strokes, Title, Wallet, WalletMark } from "../ui";
import { calm, useGo } from "../ui/motion";
import { useConnectWallet } from "../ui/Shell";
import { pictureOf, ReadError } from "./Runs";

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
      <Link to="/app" className="mt-6 inline-block font-semibold text-brand underline-offset-4 hover:underline">See all payroll</Link>
    </Page>
  );
}

function LoadedRun({ id }: { id: Hex }) {
  const { run, slips, missing, error, refetch } = useRun(id);
  const known = useKnownRun(id);
  const name = run?.label ?? known.label ?? "Payroll";
  if (missing) return <Missing />;
  if (error) return <Page head={<><Back to="/app">Payroll</Back><Title part="title">{name}</Title></>}><ReadError error={error} retry={refetch} /></Page>;
  return <RunView id={id} name={name} state={run ?? known.state} run={run} slips={slips} />;
}

/** True for a moment after a payment goes through on this page. A run that was already paid stays quiet. */
function useJustPaid(status?: number) {
  const [before, setBefore] = useState(status);
  const [paid, setPaid] = useState(false);
  if (status !== before) { // in one step with the new state, so the news starts before the next picture shows
    setBefore(status);
    if (before === RUN.CERTIFIED && status === RUN.EXECUTED) setPaid(true);
  }
  useEffect(() => {
    if (!paid) return;
    document.querySelector(".hero")?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
    const timer = setTimeout(() => setPaid(false), 2450); // as long as pay() in art.tsx
    return () => clearTimeout(timer);
  }, [paid]);
  return paid;
}

/** The page stands right away with locked amounts, and fills in when the run arrives. */
function RunView({ id, name, state, run, slips }: { id: Hex; name: string; state?: RunState; run?: RunData; slips: readonly Slip[] }) {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  const session = useSession();
  const wallet = useConnectWallet();
  const [params] = useSearchParams();
  const asked = params.get("view") === "private"; // links from Payslips open the private view
  const [view, setView] = useState<"public" | "private">(asked ? "private" : "public");
  const justPaid = useJustPaid(run?.status);
  const { company } = useCompany();
  const record = useRecord(id, run);
  const approval = approvalOf(record.record);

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

  const head = <><Back to={onlyMine ? "/app/payslips" : "/app"}>{onlyMine ? "Payslips" : "Payroll"}</Back><Title part="title">{name}</Title>{state ? <Steps run={state} approval={approval} /> : <p role="status" className="mt-2 text-sm text-muted">Reading this payroll from BNB testnet</p>}</>;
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
          <div key={i} className="not-first:mt-5"><Statement art={pictureOf(state)} facts={[{ name: "Gross pay", value: <Amount value={s.gross} /> }, { name: run ? `Tax withheld, ${formatRate(s.taxBps)}` : "Tax withheld", value: <Less value={s.tax} /> }]} total="Net pay" value={s.net} /></div>
        )) : (
          <Statement art={pictureOf(state)} facts={[{ name: "Gross pay", value: <Amount value={read(run?.totalGross)} /> }, { name: "Tax withheld", value: <Less value={read(run?.totalTax)} /> }]} total="Net pay" value={read(run?.totalNet)} news={justPaid ? "Payment sent" : undefined} />
        )}
      </div>
      {/* Under the card, so the card holds still and stays in view. Locked or open, this takes two lines. */}
      <div className="mt-4 grid min-h-12 content-start gap-2 text-sm text-muted">
        {opened.length > 0 && (correct === opened.length
          ? <p className="flex items-start gap-2 font-medium text-ink"><Check className="size-5 shrink-0 text-brand" aria-hidden="true" /><span>Gross equals net plus tax{onlyMine ? "" : opened.length === 1 ? " for this person" : ` for all ${opened.length} people`}.</span></p>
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
      {run && (role.isOwner || company) && <NextStep id={id} run={run} isOwner={role.isOwner} company={company} record={record} showAmounts={view === "private"} onUnlock={() => { setView("private"); session.unlock(); }} />}
    </>
  );

  return (
    <Page head={head} aside={summary}>
      {run && !onlyMine && <People rows={rows} />}
      <Proof id={id} />
      {paying && <CancelRun id={id} />}
    </Page>
  );
}

const Less = ({ value }: { value?: bigint }) => <>{!!value && "− "}<Amount value={value} /></>;

function Steps({ run, approval }: { run: RunState; approval: Approval }) {
  return (
    <ol className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {runSteps(run, approval).map((s) => <li key={s.name} className={`flex items-center gap-1.5 font-medium whitespace-nowrap ${s.done ? "" : "text-muted"}`}><Strokes steps={[s.done]} />{s.name}{!s.done && <span className="sr-only">, not done</span>}</li>)}
    </ol>
  );
}

type PersonRow = { employee: string; taxBps: number; gross?: bigint; tax?: bigint; net?: bigint };

/** The transactions behind the steps, so anyone can check them without this app. */
function Proof({ id }: { id: Hex }) {
  const txs = useRunTxs(id);
  const names: Record<keyof RunTxs, string> = { created: "Created", checked: "Budget check", certified: "Budget answer", paid: "Payment", cancelled: "Cancelled" };
  const done = (Object.keys(names) as (keyof RunTxs)[]).flatMap((key) => (txs[key] ? [{ name: names[key], hash: txs[key] }] : []));
  if (done.length === 0) return null;
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-4 text-sm text-muted">
      On BscScan
      {done.map(({ name, hash }) => <a key={name} href={txUrl(hash)} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center gap-0.5 font-medium text-ink underline decoration-field underline-offset-4 hover:decoration-ink">{name}<ArrowUpRight className="size-4 text-muted" aria-hidden="true" /></a>)}
    </p>
  );
}

function People({ rows }: { rows: PersonRow[] }) {
  const nameOf = useNames();
  const count = `${rows.length} ${rows.length === 1 ? "person" : "people"}`;
  return (
    <>
      <h2 className="mb-3 text-lg sm:hidden">{count}</h2>
      <Box className="sm:py-2"><ul className="sm:hidden">
        {rows.map((s, i) => (
          <li key={i} className="flex min-h-18 items-center gap-3 border-b border-line py-2.5 last:border-0">
            <WalletMark address={s.employee} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{nameOf(s.employee) ?? <Wallet address={s.employee} />}</span><span className="block text-[0.8125rem] text-muted">{s.gross !== undefined && s.tax !== undefined ? `${formatAmount(s.gross)} less ${formatAmount(s.tax)} tax` : `${formatRate(s.taxBps)} tax`}</span></span>
            <span className="text-right text-base font-semibold"><Amount value={s.net} /></span>
          </li>
        ))}
      </ul>
      <table className="hidden w-full sm:table">
        <thead><tr className="h-11 text-sm text-muted">{[count, "Gross", "Tax rate", "Tax", "Net, cUSDC"].map((h, i) => <th key={h} scope="col" className={`font-medium ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((s, i) => (
            <tr key={i} className="h-17 border-t border-line text-right"><td className="text-left"><span className="flex items-center gap-3 font-medium"><WalletMark address={s.employee} /><span className="min-w-0">{nameOf(s.employee) && <span className="block max-w-44 truncate">{nameOf(s.employee)}</span>}<span className={nameOf(s.employee) ? "block text-sm font-normal text-muted" : ""}><Wallet address={s.employee} /></span></span></span></td><td><Amount value={s.gross} /></td><td className="num">{formatRate(s.taxBps)}</td><td><Amount value={s.tax} /></td><td className="font-semibold"><Amount value={s.net} /></td></tr>
          ))}
        </tbody>
      </table></Box>
    </>
  );
}

type Step = { lead?: string; title?: string; icon?: ReactNode; note: string; go?: () => unknown; wait?: boolean; other?: { title: string; go: () => unknown }; link?: { to: string; title: string; icon?: ReactNode } };
const addFunds = { to: "/app/funds", title: "Add funds", icon: <Plus aria-hidden="true" /> };

/**
 * What has to happen in the company before the chain does anything: a second person approves.
 * The contract does not know about this step, so the app asks for it before every step that leads to a payment.
 */
function useApproval({ id, isOwner, company, record: { record, isMine, isLoading, error, refetch } }: { id: Hex; isOwner: boolean; company?: Company; record: ReturnType<typeof useRecord> }): { step: Step | null; problem: Error | null } {
  const { login, signIn, isPending: signingIn, error: signInError } = useSignIn();
  const mine = useCompany();
  const txs = useRunTxs(id);
  const add = useAddRecord();
  const ask = useAskApproval();
  const decide = useDecide();
  const saving = add.isPending || ask.isPending || decide.isPending;
  const problem = signInError ?? mine.error ?? error ?? add.error ?? ask.error ?? decide.error;

  const step = (): Step | null => {
    if (!hasServer) return null;
    if (!login) return { title: signingIn ? "Sign in your wallet" : "Sign in to continue", note: "A second person approves each payroll before it is paid. Sign in with one free signature to see where this one stands.", icon: <KeyRound aria-hidden="true" />, go: signIn, wait: signingIn };
    if (mine.error) return { title: "Try again", note: "Could not open your company.", go: () => mine.refetch() };
    if (mine.isLoading || isLoading) return { title: "Checking approval", note: "Reading your company's records.", wait: true };
    if (!company) return { note: "Name your company and add a second person, so they can approve this payroll.", link: { to: "/app/people", title: "Set up company" } };
    if (error) return { title: "Try again", note: "Your company's records are not up to date with this payroll.", go: refetch };
    if (!record) return company.role === "APPROVER" ? { note: "This payroll is not in your company's records yet. The owner or the person who made it can add it." }
      : { title: saving ? "Saving" : "Ask for approval", icon: <UserCheck aria-hidden="true" />, note: "This payroll is not in your company's records yet. Add it, then someone else on your team approves it.", go: () => add.mutate({ id, tx: txs.created }), wait: saving };
    const approval = approvalOf(record);
    if (approval === "draft") return isMine || company.role === "OWNER" ? { title: saving ? "Saving" : "Ask for approval", icon: <UserCheck aria-hidden="true" />, note: "This payroll has no approval yet. If it was sent back, cancel it and create a new one with the right figures.", go: () => ask.mutate(record), wait: saving }
      : { note: "This payroll was sent back to the person who made it." };
    if (approval === "waiting") {
      if (isMine || company.role === "OPS_ADMIN") return { lead: "Waiting for approval", note: isMine ? "You made this payroll, so someone else on your team approves it. This page updates when they do." : "The owner or an approver has to answer.", link: isMine && isOwner ? { to: "/app/team", title: "Open team", icon: <UserPlus aria-hidden="true" /> } : undefined };
      return { lead: "Needs your approval", title: saving ? "Saving" : "Approve payroll", icon: <UserCheck aria-hidden="true" />, note: isOwner ? "Unlock the amounts and check them first." : "Check who is paid and at what tax rate. Only the owner and each paid person can read the amounts.", go: () => decide.mutate({ record, decision: "APPROVE" }), wait: saving, other: { title: "Send back", go: () => decide.mutate({ record, decision: "REJECT" }) } };
    }
    return isOwner ? null : { note: "Approved. The owner checks the budget and pays." };
  };
  return { step: step(), problem };
}

/** The company's next step for this run. One at a time: the approval, then what the contract requires, in its order. */
function NextStep({ id, run, isOwner, company, record, showAmounts, onUnlock }: { id: Hex; run: RunData; isOwner: boolean; company?: Company; record: ReturnType<typeof useRecord>; showAmounts: boolean; onUnlock: () => void }) {
  const { run: act, step, error, busy } = useAction();
  const write = useSend();
  const { link } = useGo();
  const { mutateAsync: decryptPublic } = useDecryptPublicValues();
  const approval = useApproval({ id, isOwner, company, record });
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
  const ready = run.status === RUN.CERTIFIED && !approval.step;
  const funds = useFunds(ready ? address : undefined, session.unlocked, ready ? run.totalNet : undefined);
  const { left, needed } = funds;

  if (run.status !== RUN.CREATED && run.status !== RUN.CERTIFIED) return null;

  // The token pays zero without an error when payroll is short, so check the money before offering to pay.
  const payTitle = `Pay ${run.payslipCount} ${Number(run.payslipCount) === 1 ? "person" : "people"}`;
  const payStep = (): Step => {
    if (!session.unlocked) return { title: session.isUnlocking ? "Sign in your wallet" : "Unlock to pay", icon: <LockOpen aria-hidden="true" />, note: "Veyro checks that payroll holds enough before you pay. If it is short, people receive nothing and the chain does not say so.", go: onUnlock, wait: session.isUnlocking };
    if (funds.error) return { title: "Try again", note: "Could not check payroll funds. Nothing was sent.", go: funds.refetch };
    if (left === undefined || needed === undefined) return { title: "Checking funds", note: "Adding up what payroll holds.", wait: true };
    // Public view never prints an amount, not even for the owner.
    const sums = showAmounts ? `Payroll holds ${formatAmount(left)}. This run needs ${formatAmount(needed)}.` : "";
    if (left >= needed) return { title: payTitle, icon: <Send aria-hidden="true" />, note: `${sums || "Payroll holds enough for this run."} This sends net pay to everyone in one transaction.`, go: pay };
    const lead = showAmounts ? `Short by ${formatAmount(needed - left)} cUSDC` : "Payroll is short for this run";
    if (funds.hiddenDeposits === 0) return { lead, note: `${sums} Add funds before you pay.`, link: addFunds };
    return { lead, title: payTitle, note: `${sums} Another wallet also added funds that you cannot read. Pay only if you know they cover the rest.`, go: () => window.confirm("Pay without a full funds check? If payroll is short, people receive nothing.") && pay(), link: addFunds };
  };
  const next: Step = approval.step ?? (ready ? payStep()
    : run.budgetCertified ? { note: "This run is over the budget cap. Cancel it and create a smaller one." }
    : run.budgetCheckRequested ? { title: "Publish the answer", note: "Fetches the yes or no from the network and records it on chain.", go: certify }
    : { title: "Check budget", icon: <Scale aria-hidden="true" />, note: "Compares the encrypted total with your encrypted cap. The public sees only yes or no.", go: request });
  const problem = error ?? (approval.problem ? explain(approval.problem) : null) ?? (ready && session.error ? explain(session.error) : null) ?? (ready && session.unlocked && funds.error ? explain(funds.error) : null);
  const go = next.link && link(next.link.to, "match");

  return (
    <section className="mt-6" aria-label="Next step">
      {next.lead && <p className="mb-1 flex items-center gap-2 font-semibold"><CircleAlert className="size-5 text-brand" aria-hidden="true" />{next.lead}</p>}
      <p className="text-sm text-muted">{next.note} {next.link && next.title && <Link to={next.link.to} onClick={go} className="font-semibold text-brand underline-offset-4 hover:underline">{next.link.title}</Link>}</p>
      {problem && <div className="mt-3"><Problem>{problem}</Problem></div>}
      {(next.title || next.link) && (
        <div className="next-step mt-4 flex gap-2">
          {next.title ? <Button className="h-12 min-w-0 flex-1" onClick={next.go} disabled={busy || next.wait}>{!busy && !next.wait && next.icon}{step ?? next.title}</Button>
            : next.link && <Link to={next.link.to} onClick={go} className={`${buttonLook()} h-12 flex-1`}>{next.link.icon}{next.link.title}</Link>}
          {next.other && <Button kind="quiet" className="h-12" onClick={next.other.go} disabled={busy || next.wait}>{next.other.title}</Button>}
        </div>
      )}
    </section>
  );
}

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
