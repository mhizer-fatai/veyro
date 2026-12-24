import { useEncrypt } from "@zama-fhe/react-sdk";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import type { Address } from "viem";
import { useConnection, useWriteContract } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID, VAULT } from "../lib/chain";
import { checkDraft, MAX_PEOPLE, newRunId, parseAmount, type Draft, type DraftErrors } from "../lib/payroll";
import { useBudgetCapSet, useCompanyRole } from "../lib/runs";
import { useAction } from "../lib/tx";
import { Amount, Button, Problem, Sheet, Title } from "../ui";
import { useConnectWallet } from "../ui/Shell";

const call = { address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID } as const;
const field = "h-12 w-full rounded-xl border border-line bg-white px-3 placeholder:text-muted aria-invalid:border-brand";
const empty = (rate = ""): Draft => ({ wallet: "", gross: "", rate });

export function NewRun() {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  const cap = useBudgetCapSet();
  const wallet = useConnectWallet();
  return (
    <main className="pt-4 sm:pt-8">
      <Title>New payroll</Title>
      {!address ? (
        <div className="mt-5 flex flex-wrap items-center gap-4 text-muted">{wallet.hasWallet ? <><Button onClick={wallet.connect} disabled={wallet.isPending}>Connect wallet</Button><p>Connect the company or HR wallet.</p></> : <p>Open this page in a browser with a crypto wallet.</p>}</div>
      ) : role.isLoading || cap.isPending ? (
        <p role="status" className="mt-5 text-muted">Checking this wallet</p>
      ) : cap.isError ? (
        <div className="mt-5 grid justify-items-start gap-4"><Problem>Could not read the network.</Problem><Button kind="quiet" onClick={() => cap.refetch()}>Try again</Button></div>
      ) : !role.canCreate ? (
        <p className="mt-5 max-w-lg text-muted">This wallet cannot create payroll. Ask the company owner to approve it, or switch to the company wallet.</p>
      ) : !cap.isSet ? (
        role.isOwner ? <BudgetCap address={address} /> : <p className="mt-5 max-w-lg text-muted">The company owner needs to set a budget cap before anyone can create payroll.</p>
      ) : (
        <RunForm address={address} />
      )}
    </main>
  );
}

function BudgetCap({ address }: { address: Address }) {
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  const encrypt = useEncrypt();
  const { mutateAsync: write } = useWriteContract();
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
    <form onSubmit={submit} noValidate className="mt-5 max-w-sm">
      <p className="text-muted">Set a budget cap first. It is encrypted, and each payroll is checked against it.</p>
      <label className="mt-6 block text-sm font-medium" htmlFor="cap">Budget cap for each payroll, cUSDC</label>
      <input id="cap" className={`${field} num mt-1.5`} inputMode="decimal" autoComplete="off" value={value} aria-invalid={invalid} aria-describedby={invalid ? "cap-error" : undefined} onChange={(e) => setValue(e.target.value)} />
      {invalid && <p id="cap-error" className="mt-1.5 text-sm text-brand">Enter an amount, like 20000</p>}
      <Button type="submit" className="mt-5" disabled={busy}>{step ?? "Set budget cap"}</Button>
      {error && <div className="mt-4"><Problem>{error}</Problem></div>}
    </form>
  );
}

function RunForm({ address }: { address: Address }) {
  const navigate = useNavigate();
  const [label, setLabel] = useState("");
  const [rows, setRows] = useState<Draft[]>([empty()]);
  const [tried, setTried] = useState(false);
  const encrypt = useEncrypt();
  const { mutateAsync: write } = useWriteContract();
  const { run, step, error, busy } = useAction();
  const { people, errors } = checkDraft(rows);
  const total = rows.reduce((sum, r) => sum + (parseAmount(r.gross) ?? 0n), 0n);
  const edit = (i: number, key: keyof Draft, value: string) => setRows(rows.map((r, n) => (n === i ? { ...r, [key]: value } : r)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!label.trim() || people.length !== rows.length) return;
    const id = newRunId();
    const done = await run(async (s) => {
      s("Encrypting on this device");
      const { encryptedValues, inputProof } = await encrypt.mutateAsync({ values: people.map((p) => ({ type: "euint64" as const, value: p.gross })), contractAddress: VAULT, userAddress: address });
      s("Confirm in your wallet");
      return write({ ...call, functionName: "createPayrollRun", args: [id, label.trim(), people.map((p) => p.wallet), [...encryptedValues], people.map((p) => p.taxBps), inputProof] });
    });
    if (done) navigate(`/run/${id}`);
  };

  return (
    <form onSubmit={submit} noValidate className="mt-3">
      <p className="max-w-xl text-muted">Pay is encrypted on this device before it is sent. The payroll name, wallets and tax rates are public.</p>
      <fieldset disabled={busy}>
        <label htmlFor="label" className="mt-7 block text-sm font-medium">Payroll name</label>
        <input id="label" className={`${field} mt-1.5 max-w-sm`} value={label} maxLength={80} autoComplete="off" aria-invalid={tried && !label.trim()} onChange={(e) => setLabel(e.target.value)} />
        {tried && !label.trim() && <p className="mt-1.5 text-sm text-brand">Enter a name, like the month you are paying for</p>}
        <Sheet className="mt-6">
          {rows.map((row, i) => (
            <div key={i} role="group" aria-label={`Person ${i + 1}`} className="grid grid-cols-[1fr_6.5rem] gap-3 border-t border-line py-5 first:border-0 sm:grid-cols-[1fr_11rem_6.5rem_4.5rem]">
              <Cell i={i} name="wallet" label="Wallet address" row={row} error={tried ? errors[i] : undefined} edit={edit} className="col-span-2 sm:col-span-1" />
              <Cell i={i} name="gross" label="Gross pay, cUSDC" row={row} error={tried ? errors[i] : undefined} edit={edit} />
              <Cell i={i} name="rate" label="Tax rate, %" row={row} error={tried ? errors[i] : undefined} edit={edit} />
              {rows.length > 1 && <button type="button" className="h-11 justify-self-start text-sm text-muted hover:text-ink sm:mt-7 sm:justify-self-end" aria-label={`Remove person ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}>Remove</button>}
            </div>
          ))}
        </Sheet>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4">
          {rows.length < MAX_PEOPLE ? <Button kind="quiet" onClick={() => setRows([...rows, empty(rows[rows.length - 1]?.rate)])}>Add person</Button> : <p className="text-sm text-muted">One payroll holds {MAX_PEOPLE} people. Create another for the rest.</p>}
          <p className="font-semibold">Total gross <Amount value={total} /> <span className="font-normal text-muted">cUSDC</span></p>
        </div>
      </fieldset>
      <Button type="submit" className="mt-2 w-full sm:w-auto" disabled={busy}>{step ?? "Encrypt and create payroll"}</Button>
      {error && <div className="mt-4"><Problem>{error}</Problem></div>}
    </form>
  );
}

function Cell({ i, name, label, row, error, edit, className = "" }: { i: number; name: keyof Draft; label: string; row: Draft; error?: DraftErrors; edit: (i: number, key: keyof Draft, value: string) => void; className?: string }) {
  const id = `${name}-${i}`;
  const message = error?.[name];
  return (
    <div className={className}>
      <label htmlFor={id} className="text-sm font-medium whitespace-nowrap">{label}</label>
      <input id={id} className={`${field} num mt-1`} value={row[name]} inputMode={name === "wallet" ? "text" : "decimal"} autoComplete="off" spellCheck={false} aria-invalid={!!message} aria-describedby={message ? `${id}-error` : undefined} onChange={(e) => edit(i, name, e.target.value)} />
      {message && <p id={`${id}-error`} className="mt-1.5 text-sm text-brand">{message}</p>}
    </div>
  );
}
