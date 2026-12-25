import { LockKeyhole, Trash2, UserPlus } from "lucide-react";
import { useEncrypt } from "@zama-fhe/react-sdk";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { getAddress, type Address } from "viem";
import { useConnection } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { hasServer } from "../lib/api";
import { CHAIN_ID, VAULT } from "../lib/chain";
import { useAddRecord, usePeople, type Employee } from "../lib/company";
import { checkDraft, MAX_PEOPLE, newRunId, parseAmount, parseRate, taxOf, type Draft, type DraftErrors } from "../lib/payroll";
import { useBudgetCapSet, useCompanyRole } from "../lib/runs";
import { useAction, useSend } from "../lib/tx";
import { Amount, Box, Button, field, FieldError, Page, Problem, Statement, Title, WalletMark } from "../ui";
import { WithCompany } from "../ui/Company";
import { useGo } from "../ui/motion";
import { ConnectPrompt } from "../ui/Shell";
import { ReadError } from "./Runs";

const call = { address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID } as const;
type Row = Draft & { name?: string };
const empty = (rate = ""): Row => ({ wallet: "", gross: "", rate });

const head = <Title>New payroll</Title>;

export function NewRun() {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  const cap = useBudgetCapSet();
  if (address && role.canCreate && cap.isSet)
    return hasServer ? <WithCompany art="typewriter" frame={head}>{() => <Page head={head}><FromPeople address={address} /></Page>}</WithCompany> : <Page head={head}><RunForm address={address} /></Page>;
  return (
    <Page head={head}>
      {!address ? (
        <ConnectPrompt art="typewriter">Connect the company or HR wallet to create payroll.</ConnectPrompt>
      ) : role.isLoading || cap.isPending ? (
        <p role="status" className="text-muted">Checking this wallet</p>
      ) : cap.isError ? (
        <div className="grid justify-items-start gap-4"><Problem>Could not read the network.</Problem><Button kind="quiet" onClick={() => cap.refetch()}>Try again</Button></div>
      ) : !role.canCreate ? (
        <p className="max-w-lg text-muted">This wallet cannot create payroll. Ask the company owner to approve it, or switch to the company wallet.</p>
      ) : (
        role.isOwner ? <BudgetCap address={address} /> : <p className="max-w-lg text-muted">The company owner needs to set a budget cap before anyone can create payroll.</p>
      )}
    </Page>
  );
}

function FromPeople({ address }: { address: Address }) {
  const people = usePeople();
  if (people.error) return <ReadError error={people.error} retry={people.refetch} />;
  if (people.isPending) return <p className="text-muted" role="status">Reading your people</p>;
  return <RunForm address={address} people={people.data} />;
}

function BudgetCap({ address }: { address: Address }) {
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  const encrypt = useEncrypt();
  const write = useSend();
  const { run, step, error, busy } = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const amount = parseAmount(value);
    setInvalid(amount === null);
    if (amount === null) return;
    void run(async (s) => {
      s("Encrypting on this device");
      const { encryptedValues, inputProof } = await encrypt.mutateAsync({ values: [{ type: "euint64", value: amount }], contractAddress: VAULT, userAddress: address });
      s("Confirm in your wallet");
      return write({ ...call, functionName: "setBudgetCap", args: [encryptedValues[0]!, inputProof] });
    });
  };
  return (
    <form onSubmit={submit} noValidate>
      <Box className="max-w-xl py-6">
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

/** Everyone on the company's list is in the form already, with their wallet and tax rate. Leaving the pay empty leaves that person out. */
function RunForm({ address, people: team = [] }: { address: Address; people?: Employee[] }) {
  const { go, link } = useGo();
  const addRecord = useAddRecord();
  const [label, setLabel] = useState("");
  const [rows, setRows] = useState<Row[]>(() => (team.length ? team.map((p) => ({ name: p.fullName, wallet: getAddress(p.walletAddress), gross: "", rate: String(p.taxBps / 100) })) : [empty()]));
  const [tried, setTried] = useState(false);
  const encrypt = useEncrypt();
  const write = useSend();
  const { run, step, error, busy } = useAction();
  const paid = rows.filter((row) => !row.name || row.gross.trim());
  const { people, errors } = checkDraft(paid);
  const errorOf = (row: Row) => (tried ? errors[paid.indexOf(row)] : undefined);
  const nobody = tried && paid.length === 0;
  const tooMany = paid.length > MAX_PEOPLE;
  const total = paid.reduce((sum, r) => sum + (parseAmount(r.gross) ?? 0n), 0n);
  const tax = paid.reduce((sum, r) => sum + taxOf(parseAmount(r.gross) ?? 0n, parseRate(r.rate) ?? 0), 0n);
  const edit = (i: number, key: keyof Draft, value: string) => setRows(rows.map((r, n) => (n === i ? { ...r, [key]: value } : r)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!label.trim() || !paid.length || tooMany || people.length !== paid.length) return;
    const id = newRunId();
    const done = await run(async (s) => {
      s("Encrypting on this device");
      const { encryptedValues, inputProof } = await encrypt.mutateAsync({ values: people.map((p) => ({ type: "euint64" as const, value: p.gross })), contractAddress: VAULT, userAddress: address });
      s("Confirm in your wallet");
      return write({ ...call, functionName: "createPayrollRun", args: [id, label.trim(), people.map((p) => p.wallet), [...encryptedValues], people.map((p) => p.taxBps), inputProof] });
    }, hasServer ? (s, tx) => { s("Asking for approval"); return addRecord.mutateAsync({ id, tx }); } : undefined);
    if (done) go(`/app/run/${id}`, "match");
  };

  return (
    <form onSubmit={submit} noValidate className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_min(22rem,calc(50%-10.75rem))] lg:gap-6">
      <fieldset disabled={busy} className="min-w-0">
        <Box className="py-5"><label htmlFor="label" className="block text-sm font-medium">Payroll name</label>
        <input id="label" className={`${field} mt-1.5 max-w-sm`} value={label} maxLength={80} autoComplete="off" aria-invalid={tried && !label.trim()} onChange={(e) => setLabel(e.target.value)} />
        {tried && !label.trim() && <FieldError>Enter a name, like the month you are paying for</FieldError>}</Box>
        <Box className="mt-5">
          {hasServer && !team.length && <p className="border-b border-line py-4 text-sm text-muted">Pay the same people each month? <Link to="/app/people" onClick={link("/app/people", "match")} className="font-semibold text-brand underline-offset-4 hover:underline">Add them to People</Link> and they fill this in.</p>}
          {rows.map((row, i) => row.name ? (
            <div key={i} role="group" aria-label={row.name} className="grid grid-cols-[minmax(0,1fr)_9.5rem] items-center gap-3 border-t border-line py-3.5 first:border-0 sm:grid-cols-[minmax(0,1fr)_12rem]">
              <span className="flex min-w-0 items-center gap-3"><WalletMark address={row.wallet} /><span className="min-w-0"><span className="block truncate font-semibold">{row.name}</span><span className="block text-sm text-muted">{row.rate}% tax</span></span></span>
              <Cell i={i} name="gross" label="Gross pay, cUSDC" row={row} error={errorOf(row)} edit={edit} />
            </div>
          ) : (
            <div key={i} role="group" aria-label={`Person ${i + 1}`} className="relative grid grid-cols-[1fr_6.5rem] gap-3 border-t border-line py-5 first:border-0 sm:grid-cols-[1fr_10rem_6.5rem]">
              <Cell i={i} name="wallet" label="Wallet address" row={row} error={errorOf(row)} edit={edit} className="col-span-2 sm:col-span-1" />
              <Cell i={i} name="gross" label="Gross pay, cUSDC" row={row} error={errorOf(row)} edit={edit} />
              <Cell i={i} name="rate" label="Tax rate, %" row={row} error={errorOf(row)} edit={edit} />
              {rows.length > 1 && <button type="button" className="col-span-full -my-2 inline-flex h-11 items-center gap-1.5 justify-self-start text-sm font-medium text-muted hover:text-ink" aria-label={`Remove person ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}><Trash2 className="size-4.5" aria-hidden="true" />Remove</button>}
            </div>
          ))}
        <div className="border-t border-line py-5">{(nobody || tooMany) && <div className="mb-4"><Problem>{nobody ? "Enter the pay for at least one person." : `One payroll holds ${MAX_PEOPLE} people. Leave some empty and pay them in another.`}</Problem></div>}{paid.length < MAX_PEOPLE ? <Button kind="quiet" onClick={() => setRows([...rows, empty(team.length ? "" : rows[rows.length - 1]?.rate)])}><UserPlus aria-hidden="true" />{team.length ? "Add someone else" : "Add person"}</Button> : <p className="text-sm text-muted">One payroll holds {MAX_PEOPLE} people. Create another for the rest.</p>}</div>
        </Box>
      </fieldset>
      {/* On a phone the card opens the page, like on every other screen, and the button ends it. On desktop they stand together. */}
      <div className="contents lg:sticky lg:top-6 lg:grid lg:gap-4">
        <div className="order-first lg:order-none"><Statement total="Total gross" value={total} art="typewriter" facts={[{ name: "People", value: paid.length }, { name: "Tax", value: <Amount value={tax} /> }]} /></div>
        <div>
          <Button type="submit" className="h-12 w-full" disabled={busy}>{!busy && <LockKeyhole aria-hidden="true" />}{step ?? "Encrypt and create payroll"}</Button>
          <p className="mt-3 text-sm text-muted">Pay is encrypted on this device before it is sent. The payroll name, wallets and tax rates are public.{team.length > 0 && " People's names are not."}</p>
          {error && <div className="mt-4"><Problem>{error}</Problem></div>}
        </div>
      </div>
    </form>
  );
}

function Cell({ i, name, label, row, error, edit, className = "" }: { i: number; name: keyof Draft; label: string; row: Draft; error?: DraftErrors; edit: (i: number, key: keyof Draft, value: string) => void; className?: string }) {
  const id = `${name}-${i}`;
  const message = error?.[name];
  return (
    <div className={className}>
      <label htmlFor={id} className="text-sm font-medium whitespace-nowrap">{label}</label>
      <input id={id} className={`${field} mt-1`} value={row[name]} inputMode={name === "wallet" ? "text" : "decimal"} autoComplete="off" spellCheck={false} aria-invalid={!!message} aria-describedby={message ? `${id}-error` : undefined} onChange={(e) => edit(i, name, e.target.value)} />
      {message && <FieldError id={`${id}-error`}>{message}</FieldError>}
    </div>
  );
}
