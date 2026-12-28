import { LockKeyhole, UserPlus } from "lucide-react";
import { useEncrypt } from "@zama-fhe/react-sdk";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { getAddress, type Address } from "viem";
import { useConnection } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID } from "../lib/chain";
import { inks } from "../lib/dashboard";
import { useAddRecord, usePeople, type Employee } from "../lib/account";
import { checkDraft, MAX_PEOPLE, newRunId, parseAmount, taxOf } from "../lib/payroll";
import { useBudgetCapSet } from "../lib/runs";
import { useAction, useSend } from "../lib/tx";
import { inviteMessage } from "../lib/username";
import { useVaults } from "../lib/vaults";
import { Back, Box, Button, buttonLook, Chip, field, Field, FieldError, Group, Page, Problem, Title, Total, WalletMark } from "../ui";
import { Copy, copyLink } from "../ui/Copy";
import { useGo } from "../ui/motion";
import { ReadError } from "./Runs";

const head = <><Back to="/app/payroll">Payroll</Back><Title>New payroll</Title></>;

export function NewRun() {
  const { address } = useConnection();
  const cap = useBudgetCapSet();
  const people = usePeople();
  const { link } = useGo();
  const failed = [cap, people].find((one) => one.error);
  const ready = people.data?.filter((one) => one.walletAddress), waiting = people.data?.filter((one) => !one.walletAddress) ?? [];
  return (
    <Page head={head}>
      {failed ? <ReadError error={failed.error!} retry={() => void failed.refetch()} />
        : !address || !ready || cap.isPending ? <p role="status" className="text-muted">Reading your employees</p>
        : !cap.isSet ? <BudgetCap address={address} />
        : ready.length > 0 ? <RunForm address={address} team={ready} waiting={waiting} />
        : <Box title={waiting.length ? "Nobody has claimed yet" : "Add an employee first"} className="max-w-xl">
          <p className="text-muted">{waiting.length ? "You can pay people once they link their own wallet to the username you gave them. Send them the message." : "Give them a username. They link their own wallet to it, and then you can pay them."}</p>
          {waiting.length ? <div className="mt-4"><Waiting people={waiting} /></div> : <Link to="/app/employees" onClick={link("/app/employees", "match")} className={`${buttonLook()} mt-5`}><UserPlus aria-hidden="true" />Add an employee</Link>}
        </Box>}
    </Page>
  );
}

const Waiting = ({ people }: { people: Employee[] }) => (
  <ul>{people.map((one) => (
    <li key={one.id} className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line py-2.5">
      <span className="flex min-w-0 flex-1 items-center gap-3"><span className="no-wallet" aria-hidden="true" /><span className="min-w-0"><span className="block truncate font-medium">{one.fullName}</span><span className="block truncate text-sm text-muted">Awaiting @{one.username}</span></span></span>
      <span className="flex items-center gap-4"><span className="max-sm:hidden"><Chip tone="orange">Pending claim</Chip></span><Copy text={inviteMessage(one.username)} look={copyLink}>Copy message</Copy></span>
    </li>
  ))}</ul>
);

function BudgetCap({ address }: { address: Address }) {
  const { vault } = useVaults();
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  const encrypt = useEncrypt();
  const write = useSend();
  const { run, step, error, busy } = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const amount = parseAmount(value);
    setInvalid(amount === null);
    if (amount === null || !vault) return;
    void run(async (s) => {
      s("Encrypting on this device");
      const { encryptedValues, inputProof } = await encrypt.mutateAsync({ values: [{ type: "euint64", value: amount }], contractAddress: vault, userAddress: address });
      s("Confirm in your wallet");
      return write({ address: vault, abi: payrollVaultAbi, chainId: CHAIN_ID, functionName: "setBudgetCap", args: [encryptedValues[0]!, inputProof] });
    });
  };
  return (
    <form onSubmit={submit} noValidate>
      <Box title="Budget cap" className="max-w-xl">
      <p className="text-muted">Set a budget cap first. It is encrypted, and each payroll is checked against it.</p>
      <label className="mt-6 block text-sm font-medium" htmlFor="cap">Budget cap for each payroll, cUSDC</label>
      <input id="cap" className={`${field} mt-1.5`} inputMode="decimal" autoComplete="off" value={value} aria-invalid={invalid} aria-describedby={invalid ? "cap-error" : undefined} onChange={(e) => setValue(e.target.value)} />
      {invalid && <FieldError id="cap-error">Enter an amount, like 20000</FieldError>}
      <Button type="submit" className="mt-5" disabled={busy}>{step ?? "Set budget cap"}</Button>
      {error && <div className="mt-4"><Problem>{error}</Problem></div>}
      </Box>
    </form>
  );
}

/** Everyone who claimed their username is in the form already, with their wallet and tax rate. Leaving the pay empty leaves that person out. */
function RunForm({ address, team, waiting }: { address: Address; team: Employee[]; waiting: Employee[] }) {
  const { go } = useGo();
  const { vault } = useVaults();
  const addRecord = useAddRecord();
  const [label, setLabel] = useState("");
  const [pay, setPay] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const encrypt = useEncrypt();
  const write = useSend();
  const { run, step, error, busy } = useAction();
  const paid = team.filter((one) => pay[one.id]?.trim());
  const { people, errors } = checkDraft(paid.map((one) => ({ wallet: getAddress(one.walletAddress!), gross: pay[one.id]!, rate: String(one.taxBps / 100) })));
  const nobody = tried && paid.length === 0, tooMany = paid.length > MAX_PEOPLE;
  const total = paid.reduce((sum, one) => sum + (parseAmount(pay[one.id]!) ?? 0n), 0n);
  const tax = paid.reduce((sum, one) => sum + taxOf(parseAmount(pay[one.id]!) ?? 0n, one.taxBps), 0n);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!label.trim() || !paid.length || tooMany || people.length !== paid.length || !vault) return;
    const id = newRunId();
    const done = await run(async (s) => {
      s("Encrypting on this device");
      const { encryptedValues, inputProof } = await encrypt.mutateAsync({ values: people.map((p) => ({ type: "euint64" as const, value: p.gross })), contractAddress: vault, userAddress: address });
      s("Confirm in your wallet");
      return write({ address: vault, abi: payrollVaultAbi, chainId: CHAIN_ID, functionName: "createPayrollRun", args: [id, label.trim(), people.map((p) => p.wallet), [...encryptedValues], people.map((p) => p.taxBps), inputProof] });
    }, (s, tx) => { s("Saving to your records"); return addRecord.mutateAsync({ id, tx }); });
    if (done) go(`/app/run/${id}?view=private&vault=${vault}`, "match");
  };

  return (
    <form onSubmit={submit} noValidate className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20.5rem] lg:gap-6">
      <fieldset disabled={busy} className="min-w-0">
        <Box title="Details"><Field id="label" label="Payroll name" className="max-w-sm" problem={tried && !label.trim() ? "Enter a name, like the month you are paying for" : null}>{(props) => <input {...props} value={label} maxLength={80} autoComplete="off" onChange={(e) => setLabel(e.target.value)} />}</Field></Box>
        <Group title="People" className="mt-3.5 sm:mt-5">
          {team.map((one) => {
            const problem = tried ? errors[paid.indexOf(one)] : undefined, message = problem?.gross ?? problem?.wallet;
            return (
              <div key={one.id} role="group" aria-label={one.fullName} className="grid grid-cols-[minmax(0,1fr)_9.5rem] items-center gap-3 border-t border-line py-3.5 first:border-0 sm:grid-cols-[minmax(0,1fr)_12rem]">
                <span className="flex min-w-0 items-center gap-3"><WalletMark address={one.walletAddress!} /><span className="min-w-0"><span className="block truncate font-semibold">{one.fullName}</span><span className="block truncate text-sm text-muted">{one.taxBps / 100}% tax</span></span></span>
                <Field id={`gross-${one.id}`} label="Gross pay, cUSDC" problem={message}>{(props) => <input {...props} value={pay[one.id] ?? ""} inputMode="decimal" autoComplete="off" onChange={(e) => setPay({ ...pay, [one.id]: e.target.value })} />}</Field>
              </div>
            );
          })}
          {waiting.length > 0 && <Waiting people={waiting} />}
        </Group>
        {(nobody || tooMany) && <div className="mt-4"><Problem>{nobody ? "Enter the pay for at least one person." : `One payroll holds ${MAX_PEOPLE} people. Leave some empty and pay them in another.`}</Problem></div>}
      </fieldset>
      {/* On a phone the card opens the page, like on every other screen, and the button ends it. On desktop they stand together. */}
      <div className="contents lg:sticky lg:top-6 lg:grid lg:gap-4">
        <div className="order-first lg:order-none"><Total name="Total gross" value={total} parts={[{ name: "Net pay", amount: total - tax, ink: inks.payroll }, { name: "Tax withheld", amount: tax, ink: "var(--color-gold)" }, { name: "People", text: paid.length }]} /></div>
        <div>
          <Button type="submit" className="h-12 w-full" disabled={busy}>{!busy && <LockKeyhole aria-hidden="true" />}{step ?? "Encrypt and create payroll"}</Button>
          <p className="mt-3 text-sm text-muted">Pay is encrypted on this device before it is sent. The payroll name, wallets and tax rates are public. People's names are not.</p>
          {error && <div className="mt-4"><Problem>{error}</Problem></div>}
        </div>
      </div>
    </form>
  );
}
