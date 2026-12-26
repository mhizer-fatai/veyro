import { Check, LockOpen, Scale, Send, Trash2, UserCheck } from "lucide-react";
import { useDecryptPublicValues } from "@zama-fhe/react-sdk";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { isHex, type Hex } from "viem";
import { useConnection } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID, VAULT } from "../lib/chain";
import { useAddRecord, useAskApproval, useCompany, useDecide, useNames, useRecord } from "../lib/company";
import { checkMath, formatAmount, formatRate, RUN, runSteps, type RunState } from "../lib/payroll";
import { approvalOf } from "../lib/records";
import { useAmounts, useCompanyRole, useFunds, useKnownRun, useReadable, useRun, useRunTxs } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain, useAction, useSend } from "../lib/tx";
import { Amount, Back, dangerLook, Group, Page, Problem, Statement, Title, Wallet, WalletMark } from "../ui";
import { AccessNote, linkLook, ViewSwitch, type View } from "../ui/Access";
import { addFunds, NextStep, Proof, Steps, useApproval, useJustPaid, type Step } from "../ui/NextStep";
import { ReadError } from "./Runs";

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
      <Link to="/app" className={`mt-6 inline-block ${linkLook}`}>Open the dashboard</Link>
    </Page>
  );
}

function LoadedRun({ id }: { id: Hex }) {
  const { run, slips, missing, error, refetch } = useRun(id);
  const known = useKnownRun(id);
  const name = run?.label ?? known.label ?? "Payroll";
  if (missing) return <Missing />;
  if (error) return <Page head={<><Back to="/app/payroll">Payroll</Back><Title part="title">{name}</Title></>}><ReadError error={error} retry={refetch} /></Page>;
  return <RunView id={id} name={name} state={run ?? known.state} run={run} slips={slips} />;
}

/** The page stands right away with locked amounts, and fills in when the run arrives. */
function RunView({ id, name, state, run, slips }: { id: Hex; name: string; state?: RunState; run?: RunData; slips: readonly Slip[] }) {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  const session = useSession();
  const [params] = useSearchParams();
  const asked = params.get("view") === "private"; // links from Payslips open the private view
  const [view, setView] = useState<View>(asked ? "private" : "public");
  const justPaid = useJustPaid(run?.status, RUN.CERTIFIED, RUN.EXECUTED);
  const { company } = useCompany();
  const record = useRecord(id, run);
  const txs = useRunTxs(id);
  const approval = approvalOf(record.record);

  // Only offer amounts to the company, its auditors and the person on the payslip.
  // A removed auditor keeps the runs already shared, so the chain decides, not the auditor list.
  const shared = useReadable(run ? [run.totalNet] : [], address);
  const seesAll = role.isOwner || role.isAuditor || shared.handles.length > 0;
  const mine = slips.filter((s) => seesAll || s.employee.toLowerCase() === address?.toLowerCase());
  const handles = [...mine.flatMap((s) => [s.gross, s.tax, s.net]), ...(run && seesAll ? [run.totalGross, run.totalTax, run.totalNet] : [])];
  const open = view === "private" && session.unlocked;
  const amounts = useAmounts(handles, VAULT, address, open);
  const { read } = amounts;

  // On their own payslip, people see their row only.
  const onlyMine = view === "private" && !seesAll && (run ? mine.length > 0 : asked);
  const rows: PersonRow[] = onlyMine && !run ? [{ employee: "", taxBps: 0 }] : (onlyMine ? mine : slips).map((s) => ({ ...s, gross: read(s.gross), tax: read(s.tax), net: read(s.net) }));
  const opened = rows.flatMap(({ gross, tax, net, taxBps }) => (gross !== undefined && tax !== undefined && net !== undefined ? [{ gross, tax, net, taxBps }] : []));
  const correct = checkMath(opened);
  const viewName = role.isOwner ? "Company view" : role.isAuditor || shared.handles.length > 0 ? "Auditor view" : mine.length > 0 ? "My payslip" : "Private view";

  const readyToPay = role.isOwner && run?.status === RUN.CERTIFIED; // the pay button unlocks too, so show one
  const paying = role.isOwner && (run?.status === RUN.CREATED || run?.status === RUN.CERTIFIED);

  const head = <><Back to={onlyMine ? "/app/payslips" : "/app/payroll"}>{onlyMine ? "Payslips" : "Payroll"}</Back><Title part="title">{name}</Title>{state ? <Steps steps={runSteps(state, approval)} /> : <p role="status" className="mt-2 text-sm text-muted">Reading this payroll from BNB testnet</p>}</>;
  const summary = (
    <>
      <ViewSwitch view={view} setView={setView} name={viewName} />
      <div className="mt-3">
        {onlyMine ? rows.map((s, i) => (
          <div key={i} className="not-first:mt-5"><Statement facts={[{ name: "Gross pay", value: <Amount value={s.gross} /> }, { name: run ? `Tax withheld, ${formatRate(s.taxBps)}` : "Tax withheld", value: <Less value={s.tax} /> }]} total="Net pay" value={s.net} /></div>
        )) : (
          <Statement facts={[{ name: "Gross pay", value: <Amount value={read(run?.totalGross)} /> }, { name: "Tax withheld", value: <Less value={read(run?.totalTax)} /> }]} total="Net pay" value={read(run?.totalNet)} news={justPaid ? "Payment sent" : undefined} />
        )}
      </div>
      {/* Under the card, so the card holds still and stays in view. Locked or open, this takes two lines. */}
      <div className="mt-4 grid min-h-12 content-start gap-2 text-sm text-muted">
        {opened.length > 0 && (correct === opened.length
          ? <p className="flex items-start gap-2 font-medium text-ink"><Check className="size-5 shrink-0 text-green" aria-hidden="true" /><span>Gross equals net plus tax{onlyMine ? "" : opened.length === 1 ? " for this person" : ` for all ${opened.length} people`}.</span></p>
          : <Problem>The figures do not add up for {opened.length - correct} of {opened.length}.</Problem>)}
        <AccessNote view={view} checking={!run || role.isLoading || shared.isLoading || (handles.length > 0 && amounts.readable.isLoading)} amounts={amounts} connect="Connect the wallet the company paid or approved." stepUnlocks={readyToPay} quiet={paying}
          denied={role.isAuditor ? "Ask the company to share this run with you." : "Only the company, its approved auditors and each paid person can read them."} />
      </div>
      {run && (role.isOwner || company) && <Next id={id} run={run} isOwner={role.isOwner} record={record} showAmounts={view === "private"} onUnlock={() => { setView("private"); session.unlock(); }} />}
    </>
  );

  return (
    <Page head={head} aside={summary}>
      {run && !onlyMine && <People rows={rows} />}
      <div className="mt-3 flex flex-wrap items-start justify-between gap-x-6 px-1"><Proof txs={txs} />{paying && <CancelRun id={id} />}</div>
    </Page>
  );
}

const Less = ({ value }: { value?: bigint }) => <>{!!value && "− "}<Amount value={value} /></>;

type PersonRow = { employee: string; taxBps: number; gross?: bigint; tax?: bigint; net?: bigint };

function People({ rows }: { rows: PersonRow[] }) {
  const nameOf = useNames();
  const count = `${rows.length} ${rows.length === 1 ? "person" : "people"}`;
  return (
    <>
      <Group title={count}><ul className="sm:hidden">
        {rows.map((s, i) => (
          <li key={i} className="flex min-h-18 items-center gap-3 border-b border-line py-2.5 last:border-0">
            <WalletMark address={s.employee} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{nameOf(s.employee) ?? <Wallet address={s.employee} />}</span><span className="block text-[0.8125rem] text-muted">{s.gross !== undefined && s.tax !== undefined ? `${formatAmount(s.gross)} less ${formatAmount(s.tax)} tax` : `${formatRate(s.taxBps)} tax`}</span></span>
            <span className="text-right text-base font-semibold"><Amount value={s.net} /></span>
          </li>
        ))}
      </ul>
      <table className="hidden w-full sm:table">
        <thead><tr className="h-11 text-sm text-muted">{["Person", "Gross", "Tax rate", "Tax", "Net, cUSDC"].map((h, i) => <th key={h} scope="col" className={`font-medium ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((s, i) => (
            <tr key={i} className="h-17 border-t border-line text-right"><td className="text-left"><span className="flex items-center gap-3 font-medium"><WalletMark address={s.employee} /><span className="min-w-0">{nameOf(s.employee) && <span className="block max-w-44 truncate">{nameOf(s.employee)}</span>}<span className={nameOf(s.employee) ? "block text-sm font-normal text-muted" : ""}><Wallet address={s.employee} /></span></span></span></td><td><Amount value={s.gross} /></td><td className="num">{formatRate(s.taxBps)}</td><td><Amount value={s.tax} /></td><td className="font-semibold"><Amount value={s.net} /></td></tr>
          ))}
        </tbody>
      </table></Group>
    </>
  );
}

/** The company's next step for this run. One at a time: the approval, then what the contract requires, in its order. */
function Next({ id, run, isOwner, record, showAmounts, onUnlock }: { id: Hex; run: RunData; isOwner: boolean; record: ReturnType<typeof useRecord>; showAmounts: boolean; onUnlock: () => void }) {
  const { run: act, step, error, busy } = useAction();
  const write = useSend();
  const { mutateAsync: decryptPublic } = useDecryptPublicValues();
  const txs = useRunTxs(id);
  const add = useAddRecord(), ask = useAskApproval(), decide = useDecide();
  const approval = useApproval({
    thing: "payroll", isOwner, book: { ...record, approval: approvalOf(record.record) }, decide: { ...decide, go: (decision) => decide.mutate({ record: record.record!, decision }) }, ask: { ...ask, go: () => ask.mutate(record.record!) },
    add: { ...add, step: { title: add.isPending ? "Saving" : "Ask for approval", icon: <UserCheck aria-hidden="true" />, note: "This payroll is not in your company's records yet. Add it, then someone else on your team approves it.", go: () => add.mutate({ id, tx: txs.created }) } },
    check: "Check who is paid and at what tax rate. Only the owner and each paid person can read the amounts.",
  });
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
  const funds = useFunds(ready ? address : undefined, session.unlocked, "payroll", ready ? [run.totalNet] : []);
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
    if (funds.hiddenDeposits === 0) return { lead, note: `${sums} Add funds before you pay.`, link: addFunds("payroll") };
    return { lead, title: payTitle, note: `${sums} Another wallet also added funds that you cannot read. Pay only if you know they cover the rest.`, go: () => window.confirm("Pay without a full funds check? If payroll is short, people receive nothing.") && pay(), link: addFunds("payroll") };
  };
  const next: Step = approval.step ?? (ready ? payStep()
    : run.budgetCertified ? { note: "This run is over the budget cap. Cancel it and create a smaller one." }
    : run.budgetCheckRequested ? { title: "Publish the answer", note: "Fetches the yes or no from the network and records it on chain.", go: certify }
    : { title: "Check budget", icon: <Scale aria-hidden="true" />, note: "Compares the encrypted total with your encrypted cap. The public sees only yes or no.", go: request });
  const problem = error ?? (approval.problem ? explain(approval.problem) : null) ?? (ready && session.error ? explain(session.error) : null) ?? (ready && session.unlocked && funds.error ? explain(funds.error) : null);
  return <NextStep next={next} step={step} busy={busy} problem={problem} />;
}

/** Kept apart from the pay button, under the people it affects. */
function CancelRun({ id }: { id: Hex }) {
  const { run: act, step, error, busy } = useAction();
  const write = useSend();
  const cancel = () => window.confirm("Cancel this payroll? You cannot undo this.") && act((s) => { s("Confirm in your wallet"); return write({ address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID, functionName: "cancelRun", args: [id] }); });
  return (
    <div>
      <button type="button" className={dangerLook} onClick={cancel} disabled={busy}><Trash2 aria-hidden="true" />{step ?? "Cancel payroll"}</button>
      {error && <Problem>{error}</Problem>}
    </div>
  );
}
