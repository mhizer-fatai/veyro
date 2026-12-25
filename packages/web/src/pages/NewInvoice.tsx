import { LockKeyhole, UserPlus } from "lucide-react";
import { useEncrypt } from "@zama-fhe/react-sdk";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { getAddress, type Address } from "viem";
import { useConnection } from "wagmi";
import { invoicePayAbi } from "../generated/abi";
import { hasServer } from "../lib/api";
import { CHAIN_ID, INVOICES } from "../lib/chain";
import { useAddInvoiceRecord, useInvoiceRecords, useVendors, type Vendor } from "../lib/company";
import { inDays } from "../lib/invoices";
import { newRunId, parseAmount, parseRate, parseWallet, taxOf } from "../lib/payroll";
import { useInvoiceRole } from "../lib/runs";
import { useAction, useSend } from "../lib/tx";
import { Amount, Back, Box, Button, buttonLook, field, FieldError, Page, Problem, Statement, Title } from "../ui";
import { WithCompany } from "../ui/Company";
import { useGo } from "../ui/motion";
import { ConnectPrompt } from "../ui/Shell";
import { walletProblem } from "./People";
import { ReadError } from "./Runs";

const head = <><Back to="/app/invoices">Invoices</Back><Title>New invoice</Title></>;

export function NewInvoice() {
  const { address } = useConnection();
  const role = useInvoiceRole(address);
  if (address && role.canCreate) return hasServer ? <WithCompany frame={head}>{() => <Page head={head}><FromVendors address={address} /></Page>}</WithCompany> : <Page head={head}><Form address={address} /></Page>;
  return (
    <Page head={head}>
      {!address ? <ConnectPrompt>Connect the company wallet to create an invoice.</ConnectPrompt>
        : role.isLoading ? <p role="status" className="text-muted">Checking this wallet</p>
        : <p className="max-w-lg text-muted">This wallet cannot create invoices. Ask the company owner to add it to the team as a maker.</p>}
    </Page>
  );
}

function FromVendors({ address }: { address: Address }) {
  const vendors = useVendors();
  const { link } = useGo();
  if (vendors.error) return <ReadError error={vendors.error} retry={vendors.refetch} />;
  if (vendors.isPending) return <p className="text-muted" role="status">Reading your vendors</p>;
  if (vendors.data.length === 0) return (
    <Box className="max-w-xl py-6">
      <h2 className="text-xl">Add the vendor first</h2>
      <p className="mt-1.5 text-muted">Veyro needs the wallet to pay and the tax rate to withhold. You enter them once.</p>
      <Link to="/app/vendors" onClick={link("/app/vendors", "match")} className={`${buttonLook()} mt-5`}><UserPlus aria-hidden="true" />Add a vendor</Link>
    </Box>
  );
  return <Form address={address} vendors={vendors.data} />;
}

/** A labelled field with its problem under it. */
function Field({ id, label, problem, children, className = "" }: { id: string; label: string; problem?: string | null; children: (props: { id: string; className: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {children({ id, className: `${field} mt-1`, "aria-invalid": !!problem, "aria-describedby": problem ? `${id}-error` : undefined })}
      {problem && <FieldError id={`${id}-error`}>{problem}</FieldError>}
    </div>
  );
}

const numberProblem = (number: string, taken: boolean) => (!number.trim() ? "Enter the number on the invoice" : taken ? "You already have an invoice with this number" : null);

function Form({ address, vendors }: { address: Address; vendors?: Vendor[] }) {
  const { go } = useGo();
  const addRecord = useAddInvoiceRecord();
  const records = useInvoiceRecords();
  const encrypt = useEncrypt();
  const write = useSend();
  const { run, step, error, busy } = useAction();
  const [draft, setDraft] = useState({ vendorId: "", wallet: "", number: "", amount: "", rate: "", due: inDays(30) });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<typeof draft>) => setDraft({ ...draft, ...patch });
  const vendor = vendors?.find((one) => one.id === draft.vendorId);
  const wallet = vendor ? getAddress(vendor.walletAddress) : parseWallet(draft.wallet);
  const amount = parseAmount(draft.amount), rate = parseRate(draft.rate);
  const tax = taxOf(amount ?? 0n, rate ?? 0);
  const taken = [...(records.data?.values() ?? [])].some((record) => record.invoiceNumber === draft.number.trim());
  const problems = {
    vendor: wallet ? null : vendors ? "Choose a vendor" : walletProblem(draft.wallet),
    number: vendors ? numberProblem(draft.number, taken) : null,
    amount: amount === null ? "Enter an amount, like 1200" : null,
    rate: rate === null ? "Enter 0 to 100" : null,
    due: vendors && !draft.due ? "Choose a date" : null,
  };
  const show = (key: keyof typeof problems) => (tried ? problems[key] : null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean) || !wallet || amount === null || rate === null) return;
    // Both are random. An id made from the number could be guessed, and would tell the public which invoice this is.
    const id = newRunId(), reference = newRunId();
    const done = await run(async (s) => {
      s("Encrypting on this device");
      const { encryptedValues, inputProof } = await encrypt.mutateAsync({ values: [{ type: "euint64", value: amount }], contractAddress: INVOICES, userAddress: address });
      s("Confirm in your wallet");
      return write({ address: INVOICES, abi: invoicePayAbi, chainId: CHAIN_ID, functionName: "createInvoice", args: [id, reference, wallet, rate, encryptedValues[0]!, inputProof] });
    }, vendor ? (s, tx) => { s("Asking for approval"); return addRecord.mutateAsync({ id, tx, vendorId: vendor.id, invoiceNumber: draft.number.trim(), dueDate: draft.due }); } : undefined);
    if (done) go(`/app/invoices/${id}`, "match");
  };

  return (
    <form onSubmit={submit} noValidate className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20.5rem] lg:gap-6">
      <fieldset disabled={busy} className="min-w-0">
        <Box className="grid gap-4 py-6 sm:grid-cols-2">
          <Field id="vendor" label={vendors ? "Vendor" : "Vendor's wallet address"} problem={show("vendor")} className="sm:col-span-2">
            {(props) => vendors ? (
              <select {...props} value={draft.vendorId} onChange={(e) => { const next = vendors.find((one) => one.id === e.target.value); set({ vendorId: e.target.value, ...(next && { rate: String(next.whtBps / 100), due: inDays(next.paymentTermsDays) }) }); }}>
                <option value="" disabled>Choose a vendor</option>
                {vendors.map((one) => <option key={one.id} value={one.id}>{one.legalName}</option>)}
              </select>
            ) : <input {...props} value={draft.wallet} autoComplete="off" spellCheck={false} onChange={(e) => set({ wallet: e.target.value })} />}
          </Field>
          {vendors && <Field id="number" label="Invoice number" problem={show("number")}>{(props) => <input {...props} value={draft.number} maxLength={60} autoComplete="off" spellCheck={false} onChange={(e) => set({ number: e.target.value })} />}</Field>}
          {vendors && <Field id="due" label="Pay by" problem={show("due")}>{(props) => <input {...props} type="date" value={draft.due} onChange={(e) => set({ due: e.target.value })} />}</Field>}
          <Field id="amount" label="Invoice total, cUSDC" problem={show("amount")}>{(props) => <input {...props} value={draft.amount} inputMode="decimal" autoComplete="off" onChange={(e) => set({ amount: e.target.value })} />}</Field>
          <Field id="rate" label="Withholding tax, %" problem={show("rate")}>{(props) => <input {...props} value={draft.rate} inputMode="decimal" autoComplete="off" onChange={(e) => set({ rate: e.target.value })} />}</Field>
        </Box>
      </fieldset>
      {/* On a phone the card opens the page and the button ends it, like on New payroll. */}
      <div className="contents lg:sticky lg:top-6 lg:grid lg:gap-4">
        <div className="order-first lg:order-none"><Statement total="Vendor receives" value={(amount ?? 0n) - tax} facts={[{ name: "Invoice total", value: <Amount value={amount ?? 0n} /> }, { name: "Tax withheld", value: <Amount value={tax} /> }]} /></div>
        <div>
          <Button type="submit" className="h-12 w-full" disabled={busy}>{!busy && <LockKeyhole aria-hidden="true" />}{step ?? "Encrypt and create invoice"}</Button>
          <p className="mt-3 text-sm text-muted">The total is encrypted on this device before it is sent. The vendor's wallet and the tax rate are public.{vendors && " The name, number and date are not."}</p>
          {error && <div className="mt-4"><Problem>{error}</Problem></div>}
        </div>
      </div>
    </form>
  );
}

/** For an invoice that is on the chain while the company's records missed it, like after a lost connection. The number and date were never on the chain. */
export function MissingDetails({ id, vendor, tx }: { id: `0x${string}`; vendor: Address; tx?: `0x${string}` }) {
  const vendors = useVendors();
  const records = useInvoiceRecords();
  const add = useAddInvoiceRecord();
  const [number, setNumber] = useState("");
  const [due, setDue] = useState(inDays(30));
  const [tried, setTried] = useState(false);
  const known = vendors.data?.find((one) => one.walletAddress === vendor.toLowerCase());
  const problem = numberProblem(number, [...(records.data?.values() ?? [])].some((record) => record.invoiceNumber === number.trim()));
  if (vendors.isPending) return null;
  if (!known) return <p className="text-sm text-muted">This vendor is not on your list. <Link to="/app/vendors" className="font-medium text-brand underline-offset-4 hover:underline">Add them</Link>, then come back to ask for approval.</p>;
  const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); if (!problem && due) add.mutate({ id, tx, vendorId: known.id, invoiceNumber: number.trim(), dueDate: due }); };
  return (
    <form onSubmit={submit} noValidate className="mt-6 grid grid-cols-2 gap-3">
      <p className="col-span-2 text-sm text-muted">Your company's records missed this invoice. Enter these again, then someone else on your team approves it.</p>
      <Field id="number" label="Invoice number" problem={tried ? problem : null}>{(props) => <input {...props} value={number} maxLength={60} autoComplete="off" onChange={(e) => setNumber(e.target.value)} />}</Field>
      <Field id="due" label="Pay by" problem={tried && !due ? "Choose a date" : null}>{(props) => <input {...props} type="date" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
      <Button type="submit" className="col-span-2 h-12" disabled={add.isPending}>{add.isPending ? "Saving" : "Ask for approval"}</Button>
      {add.error && <div className="col-span-2"><Problem>{add.error.message}</Problem></div>}
    </form>
  );
}
