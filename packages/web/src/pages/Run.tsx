import { Check, FolderInput, LockOpen, Scale, Send, Trash2 } from "lucide-react";
import { useDecryptPublicValues } from "@zama-fhe/react-sdk";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { isHex, type Hex } from "viem";
import { useConnection } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID } from "../lib/chain";
import { inks } from "../lib/dashboard";
import { useAddRecord, useConfirmRun, useNames, useRecord } from "../lib/account";
import { checkMath, formatAmount, formatRate, RUN, runSteps, type RunState } from "../lib/payroll";
import { reviewOf } from "../lib/records";
import { useAmounts, useFunds, useKnownRun, useRun, useRunTxs, useVaultOwner } from "../lib/runs";
import { useSession } from "../lib/session";
import { LEGACY_VAULT_WARNING, useSolvencyCertifier, useSolvencySupport } from "../lib/solvency";
import { explain, useAction, useSend } from "../lib/tx";
import { useVaults } from "../lib/vaults";
import { Amount, Back, dangerLook, Group, Page, Problem, Title, Total, Wallet, WalletMark } from "../ui";
import { AccessNote, linkLook, ViewSwitch, type View } from "../ui/Access";
import { addFunds, NextStep, Proof, Steps, useReview, useJustPaid, type Step } from "../ui/NextStep";
import { useAsk } from "../ui/Ask";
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
      <Link to="/app" className={`mt-6 inline-block ${linkLook}`}>Open Veyro</Link>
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
  const { vault } = useVaults();
  const role = useVaultOwner();
  const isOwner = !!address && role.data?.toLowerCase() === address.toLowerCase();
  const session = useSession();
  const [params] = useSearchParams();
  const asked = params.get("view") === "private"; // links from Payslips open the private view
  const [view, setView] = useState<View>(asked ? "private" : "public");
  const justPaid = useJustPaid(run?.status, RUN.CERTIFIED, RUN.EXECUTED);
  const record = useRecord(id, run);
  const txs = useRunTxs(id);
  const review = reviewOf(record.record);

  // Only offer amounts to the business and the person on the payslip.
  const mine = slips.filter((s) => isOwner || s.employee.toLowerCase() === address?.toLowerCase());
  const handles = [...mine.flatMap((s) => [s.gross, s.tax, s.net]), ...(run && isOwner ? [run.totalGross, run.totalTax, run.totalNet] : [])];
  const open = view === "private" && session.unlocked;
  const amounts = useAmounts(handles, vault, address, open);
  const { read } = amounts;

  // On their own payslip, people see their row only.
  const onlyMine = view === "private" && !isOwner && (run ? mine.length > 0 : asked);
  const rows: PersonRow[] = onlyMine && !run ? [{ employee: "", taxBps: 0 }] : (onlyMine ? mine : slips).map((s) => ({ ...s, gross: read(s.gross), tax: read(s.tax), net: read(s.net) }));
  const opened = rows.flatMap(({ gross, tax, net, taxBps }) => (gross !== undefined && tax !== undefined && net !== undefined ? [{ gross, tax, net, taxBps }] : []));
  const correct = checkMath(opened);
  const viewName = isOwner ? "Business view" : mine.length > 0 ? "My payslip" : "Private view";

  const readyToPay = isOwner && run?.status === RUN.CERTIFIED; // the pay button unlocks too, so show one
  const paying = isOwner && (run?.status === RUN.CREATED || run?.status === RUN.CERTIFIED);

  const head = <>{isOwner && !onlyMine ? <Back to="/app/payroll">Payroll</Back> : (onlyMine || mine.length > 0) && <Back to="/app">My payslips</Back>}<Title part="title">{name}</Title>{state ? <Steps steps={runSteps(state, review)} /> : <p role="status" className="mt-2 text-sm text-muted">Reading this payroll from BNB testnet</p>}</>;
  const summary = (
    <>
      <ViewSwitch view={view} setView={setView} name={viewName} />
      <div className="mt-3">
        {onlyMine ? rows.map((s, i) => (
          <div key={i} className="not-first:mt-5"><Total name="Net pay" value={s.net} ink={inks.payroll} parts={[{ name: `Tax withheld${run ? `, ${formatRate(s.taxBps)}` : ""}`, amount: s.tax, less: true, ink: "var(--color-gold)" }, { name: "Gross pay", amount: s.gross }]} /></div>
        )) : (
          <Total name="Net pay" value={read(run?.totalNet)} ink={inks.payroll} news={justPaid ? "Payment sent" : undefined} parts={[{ name: "Tax withheld", amount: read(run?.totalTax), less: true, ink: "var(--color-gold)" }, { name: "Gross pay", amount: read(run?.totalGross) }]} />
        )}
      </div>
      {/* Under the card, so the card holds still and stays in view. Locked or open, this takes two lines. */}
      <div className="mt-4 grid min-h-12 content-start gap-2 text-sm text-muted">
        {opened.length > 0 && (correct === opened.length
          ? <p className="flex items-start gap-2 font-medium text-ink"><Check className="size-5 shrink-0 text-green" aria-hidden="true" /><span>Gross equals net plus tax{onlyMine ? "" : opened.length === 1 ? " for this person" : ` for all ${opened.length} people`}.</span></p>
          : <Problem>The figures do not add up for {opened.length - correct} of {opened.length}.</Problem>)}
        <AccessNote view={view} checking={!run || role.isLoading || (handles.length > 0 && amounts.readable.isLoading)} amounts={amounts} connect="Connect the wallet that was paid." stepUnlocks={readyToPay} quiet={paying}
          denied="Only the business can read all of them, and each paid person their own." />
      </div>
      {run && isOwner && <Next id={id} run={run} name={name} record={record} showAmounts={view === "private"} onUnlock={() => { setView("private"); session.unlock(); }} />}
      {onlyMine && <div className="mt-2 px-1"><Proof txs={txs} /></div>}
    </>
  );

  return (
    <Page head={head} aside={summary}>
      {!onlyMine && <>{run && <People rows={rows} showNames={view === "private"} />}<div className="mt-3 flex flex-wrap items-start justify-between gap-x-6 px-1"><Proof txs={txs} />{paying && <CancelRun id={id} />}</div></>}
    </Page>
  );
}

type PersonRow = { employee: string; taxBps: number; gross?: bigint; tax?: bigint; net?: bigint };

function People({ rows, showNames }: { rows: PersonRow[]; showNames: boolean }) {
  const directoryName = useNames();
  const nameOf = (wallet: string) => showNames ? directoryName(wallet) : undefined;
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

/** The owner's next step for this run. One at a time: the review, then what the contract requires, in its order. */
function Next({ id, run, name, record, showAmounts, onUnlock }: { id: Hex; run: RunData; name: string; record: ReturnType<typeof useRecord>; showAmounts: boolean; onUnlock: () => void }) {
  const { run: act, step, error, busy } = useAction();
  const write = useSend();
  const { vault } = useVaults();
  const { mutateAsync: decryptPublic } = useDecryptPublicValues();
  const txs = useRunTxs(id);
  const add = useAddRecord(), confirm = useConfirmRun();
  const count = `${run.payslipCount} ${Number(run.payslipCount) === 1 ? "person" : "people"}`;
  const review = useReview({
    thing: "payroll", book: { ...record, review: reviewOf(record.record) }, confirm: { ...confirm, go: () => confirm.mutate(record.record!.id) },
    add: { ...add, step: { title: add.isPending ? "Saving" : "Add to records", icon: <FolderInput aria-hidden="true" />, note: "This payroll is on the blockchain, but not in your records yet. Add it, then confirm it.", go: () => add.mutate({ id, tx: txs.created }) } },
    summary: <p className="font-medium text-ink">{name}, {count} to pay.</p>,
  });
  const call = { address: vault!, abi: payrollVaultAbi, chainId: CHAIN_ID } as const;

  const request = () => act((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "requestBudgetCheck", args: [id] }); });
  const certify = () => act(async (s) => {
    s("Getting the answer");
    const { clearValues, decryptionProof } = await decryptPublic([run.withinBudget]);
    const passed = clearValues[run.withinBudget];
    if (passed === undefined) throw new Error("The network has not returned an answer yet. Try again in a moment.");
    s("Confirm in your wallet");
    return write({ ...call, functionName: "certifyBudget", args: [id, Boolean(passed), decryptionProof] });
  });
  const certifySolvency = useSolvencyCertifier();
  const { support } = useSolvencySupport(vault);
  const ask = useAsk();
  const pay = () => act(async (s, confirm) => {
    // A legacy vault has no funds proof: only pay after the owner explicitly
    // confirms they checked the funds, knowing a short vault can send zero.
    const legacyConfirmed = support !== "legacy" || (await ask({ title: "Pay without the funds proof?", note: LEGACY_VAULT_WARNING, yes: "I checked the funds, pay", no: "Back", danger: true }));
    if (!legacyConfirmed) throw new Error("Nothing was sent.");
    // The contract only executes with a passing solvency certificate that has
    // reserved this run's gross total, so an underfunded run cannot be marked paid.
    await certifySolvency(vault!, payrollVaultAbi, id, run, s, confirm, "Payroll does not hold enough for this run, including tax and money reserved for other runs. Add funds, then pay again.", legacyConfirmed);
    s("Confirm in your wallet");
    return write({ ...call, functionName: "executePayrollRun", args: [id] });
  });

  const { address } = useConnection();
  const session = useSession();
  const ready = run.status === RUN.CERTIFIED && !review.step;
  const funds = useFunds(ready ? address : undefined, session.unlocked, "payroll", ready ? [run.totalGross] : []);
  const { left, needed } = funds;

  if (run.status !== RUN.CREATED && run.status !== RUN.CERTIFIED) return null;

  // The token pays zero without an error when payroll is short, so check the money before offering to pay.
  const payTitle = `Pay ${count}`;
  const payStep = (): Step => {
    if (!session.unlocked) return { title: session.isUnlocking ? "Sign in your wallet" : "Unlock to pay", icon: <LockOpen aria-hidden="true" />, note: "Before paying, the contract proves payroll holds enough and reserves this run. If it is short, payment is blocked.", go: onUnlock, wait: session.isUnlocking };
    if (funds.error) return { title: "Try again", note: "Could not check payroll funds. Nothing was sent.", go: funds.refetch };
    if (left === undefined || needed === undefined || funds.refreshing) return { title: "Checking funds", note: "Adding up what payroll holds.", wait: true };
    // Public view never prints an amount, not even for the owner.
    const sums = showAmounts ? `Payroll holds ${formatAmount(left)}. This run needs ${formatAmount(needed)} gross, including tax to reserve.` : "";
    if (left >= needed) return { title: payTitle, icon: <Send aria-hidden="true" />, note: support === "legacy" ? `${sums} ${LEGACY_VAULT_WARNING}` : `${sums || "Payroll holds enough for this run."} The contract proves it and reserves the money, then sends net pay to everyone.`, go: pay };
    const lead = showAmounts ? `Short by ${formatAmount(needed - left)} cUSDC` : "Payroll is short for this run";
    if (funds.hiddenDeposits === 0) return { lead, note: `${sums} Add funds before you pay.`, link: addFunds("payroll") };
    return { lead, title: payTitle, note: support === "legacy" ? `${sums} Another wallet also added funds that you cannot read. ${LEGACY_VAULT_WARNING}` : `${sums} Another wallet also added funds that you cannot read. The contract's funds proof decides: if payroll is still short, payment is blocked.`, go: pay, link: addFunds("payroll") };
  };
  const next: Step = review.step ?? (ready ? payStep()
    : run.budgetCertified ? { note: "The budget check did not pass, so this payroll cannot be paid. Cancel it and create a smaller one." }
    : run.budgetCheckRequested ? { title: "Publish the answer", note: "Fetches the yes or no from the network and records it on chain.", go: certify }
    : { title: "Check budget", icon: <Scale aria-hidden="true" />, note: "Compares the encrypted total with your encrypted cap. The public sees only yes or no.", go: request });
  const problem = error ?? (review.problem ? explain(review.problem) : null) ?? (ready && session.error ? explain(session.error) : null) ?? (ready && session.unlocked && funds.error ? explain(funds.error) : null);
  return <NextStep next={next} step={step} busy={busy} problem={problem} />;
}

/** Kept apart from the pay button, under the people it affects. */
function CancelRun({ id }: { id: Hex }) {
  const { run: act, step, error, busy } = useAction();
  const write = useSend();
  const { vault } = useVaults();
  const ask = useAsk();
  const cancel = async () => await ask({ title: "Cancel this payroll?", note: "You cannot undo this. You can create a new one.", yes: "Cancel payroll", no: "Keep it", danger: true }) && act((s) => { s("Confirm in your wallet"); return write({ address: vault!, abi: payrollVaultAbi, chainId: CHAIN_ID, functionName: "cancelRun", args: [id] }); });
  return (
    <div>
      <button type="button" className={dangerLook} onClick={cancel} disabled={busy}><Trash2 aria-hidden="true" />{step ?? "Cancel payroll"}</button>
      {error && <Problem>{error}</Problem>}
    </div>
  );
}
