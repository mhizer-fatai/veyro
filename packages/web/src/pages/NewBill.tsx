import { LockKeyhole, UserPlus } from "lucide-react";
import { useEncrypt } from "@zama-fhe/react-sdk";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { getAddress, type Address } from "viem";
import { useConnection } from "wagmi";
import { invoicePayAbi } from "../generated/abi";
import { CHAIN_ID } from "../lib/chain";
import { inks } from "../lib/dashboard";
import { useAddInvoiceRecord, useInvoiceRecords, useSuppliers, type Supplier } from "../lib/account";
import { inDays, invoiceReferenceCommitment, newInvoiceReferenceSalt } from "../lib/invoices";
import { newRunId, parseAmount, parseRate, taxOf } from "../lib/payroll";
import { useAction, useSend } from "../lib/tx";
import { useVaults } from "../lib/vaults";
import { Back, Box, Button, buttonLook, Field, Page, Problem, Title, Total } from "../ui";
import { useGo } from "../ui/motion";
import { ReadError } from "./Runs";

const head = <><Back to="/app/bills">Bills</Back><Title>New bill</Title></>;

export function NewBill() {
  const { address } = useConnection();
  const suppliers = useSuppliers();
  const { link } = useGo();
  const known = suppliers.data?.filter((one) => one.walletAddress);
  return (
    <Page head={head}>
      {suppliers.error ? <ReadError error={suppliers.error} retry={suppliers.refetch} />
        : !known || !address ? <p className="text-muted" role="status">Reading your business partners</p>
        : known.length > 0 ? <Form address={address} suppliers={known} />
        : <Box title="Add the business partner first" className="max-w-xl">
          <p className="text-muted">Ask them for their business username on Veyro. It gives you the wallet to pay.</p>
          <Link to="/app/suppliers" onClick={link("/app/suppliers", "match")} className={`${buttonLook()} mt-5`}><UserPlus aria-hidden="true" />Add a business partner</Link>
        </Box>}
    </Page>
  );
}

const numberProblem = (number: string, taken: boolean) => (!number.trim() ? "Enter the number on the bill" : taken ? "You already have a bill with this number" : null);

function Form({ address, suppliers }: { address: Address; suppliers: Supplier[] }) {
  const { go } = useGo();
  const { invoices: invoicePay } = useVaults();
  const addRecord = useAddInvoiceRecord();
  const records = useInvoiceRecords();
  const encrypt = useEncrypt();
  const write = useSend();
  const { run, step, error, busy } = useAction();
  const [draft, setDraft] = useState({ vendorId: "", number: "", amount: "", rate: "", due: inDays(30) });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<typeof draft>) => setDraft({ ...draft, ...patch });
  const supplier = suppliers.find((one) => one.id === draft.vendorId);
  const amount = parseAmount(draft.amount), rate = parseRate(draft.rate);
  const tax = taxOf(amount ?? 0n, rate ?? 0);
  const taken = [...(records.data?.values() ?? [])].some((record) => record.invoiceNumber === draft.number.trim());
  const problems = {
    supplier: supplier ? null : "Choose a business partner",
    number: numberProblem(draft.number, taken),
    amount: amount === null ? "Enter an amount, like 1200" : null,
    rate: rate === null ? "Enter 0 to 100" : null,
    due: draft.due ? null : "Choose a date",
  };
  const show = (key: keyof typeof problems) => (tried ? problems[key] : null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean) || !supplier || amount === null || rate === null || !invoicePay) return;
    // The id is random and the public reference is a salted commitment, never
    // an unsalted hash of the guessable bill number. The salt stays in the
    // private backend record so the commitment can be verified off-chain.
    const id = newRunId();
    const referenceSalt = newInvoiceReferenceSalt();
    const reference = invoiceReferenceCommitment({
      salt: referenceSalt,
      vendorWallet: getAddress(supplier.walletAddress!),
      invoiceNumber: draft.number.trim(),
      dueDate: draft.due,
    });
    const done = await run(async (s) => {
      s("Encrypting on this device");
      const { encryptedValues, inputProof } = await encrypt.mutateAsync({ values: [{ type: "euint64", value: amount }], contractAddress: invoicePay, userAddress: address });
      s("Confirm in your wallet");
      return write({ address: invoicePay, abi: invoicePayAbi, chainId: CHAIN_ID, functionName: "createInvoice", args: [id, reference, getAddress(supplier.walletAddress!), rate, encryptedValues[0]!, inputProof] });
    }, (s, tx) => { s("Saving to your records"); return addRecord.mutateAsync({ id, tx, vendorId: supplier.id, invoiceNumber: draft.number.trim(), dueDate: draft.due, referenceSalt }); });
    if (done) go(`/app/bills/${id}?view=private&bills=${invoicePay}`, "match");
  };

  return (
    <form onSubmit={submit} noValidate className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20.5rem] lg:gap-6">
      <fieldset disabled={busy} className="min-w-0">
        <Box title="Details"><div className="grid gap-4 sm:grid-cols-2">
          <Field id="supplier" label="Business partner" problem={show("supplier")} className="sm:col-span-2">
            {(props) => (
              <select {...props} value={draft.vendorId} onChange={(e) => { const next = suppliers.find((one) => one.id === e.target.value); set({ vendorId: e.target.value, ...(next && { rate: String(next.whtBps / 100), due: inDays(next.paymentTermsDays) }) }); }}>
                <option value="" disabled>Choose a business partner</option>
                {suppliers.map((one) => <option key={one.id} value={one.id}>{one.legalName}, @{one.businessUsername}</option>)}
              </select>
            )}
          </Field>
          <Field id="number" label="Bill number" problem={show("number")}>{(props) => <input {...props} value={draft.number} maxLength={60} autoComplete="off" spellCheck={false} onChange={(e) => set({ number: e.target.value })} />}</Field>
          <Field id="due" label="Pay by" problem={show("due")}>{(props) => <input {...props} type="date" value={draft.due} onChange={(e) => set({ due: e.target.value })} />}</Field>
          <Field id="amount" label="Bill total, cUSDC" problem={show("amount")}>{(props) => <input {...props} value={draft.amount} inputMode="decimal" autoComplete="off" onChange={(e) => set({ amount: e.target.value })} />}</Field>
          <Field id="rate" label="Withholding tax, %" problem={show("rate")}>{(props) => <input {...props} value={draft.rate} inputMode="decimal" autoComplete="off" onChange={(e) => set({ rate: e.target.value })} />}</Field>
        </div></Box>
      </fieldset>
      {/* On a phone the card opens the page and the button ends it, like on New payroll. */}
      <div className="contents lg:sticky lg:top-6 lg:grid lg:gap-4">
        <div className="order-first lg:order-none"><Total name="Business partner receives" value={(amount ?? 0n) - tax} ink={inks.bills} parts={[{ name: "Tax withheld", amount: tax, less: true, ink: "var(--color-gold)" }, { name: "Bill total", amount: amount ?? 0n }]} /></div>
        <div>
          <Button type="submit" className="h-12 w-full" disabled={busy}>{!busy && <LockKeyhole aria-hidden="true" />}{step ?? "Encrypt and create bill"}</Button>
          <p className="mt-3 text-sm text-muted">The total is encrypted on this device before it is sent. The business partner's wallet and the tax rate are public. The name, number and date are not.</p>
          {error && <div className="mt-4"><Problem>{error}</Problem></div>}
        </div>
      </div>
    </form>
  );
}

/** For a bill that is on the chain while the business's records missed it, like after a lost connection. The number and date were never on the chain. */
export function MissingDetails({ id, vendor, tx }: { id: `0x${string}`; vendor: Address; tx?: `0x${string}` }) {
  const suppliers = useSuppliers();
  const records = useInvoiceRecords();
  const add = useAddInvoiceRecord();
  const [number, setNumber] = useState("");
  const [due, setDue] = useState(inDays(30));
  const [tried, setTried] = useState(false);
  const known = suppliers.data?.find((one) => one.walletAddress === vendor.toLowerCase());
  const problem = numberProblem(number, [...(records.data?.values() ?? [])].some((record) => record.invoiceNumber === number.trim()));
  if (suppliers.isPending) return null;
  if (!known) return <p className="text-sm text-muted">This business partner is not on your list. <Link to="/app/suppliers" className="font-medium text-brand underline-offset-4 hover:underline">Add them</Link>, then come back to this bill.</p>;
  const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); if (!problem && due) add.mutate({ id, tx, vendorId: known.id, invoiceNumber: number.trim(), dueDate: due }); };
  return (
    <form onSubmit={submit} noValidate className="mt-6 grid grid-cols-2 gap-3">
      <p className="col-span-2 text-sm text-muted">Your records missed this bill. Enter these again, then confirm it.</p>
      <Field id="number" label="Bill number" problem={tried ? problem : null}>{(props) => <input {...props} value={number} maxLength={60} autoComplete="off" onChange={(e) => setNumber(e.target.value)} />}</Field>
      <Field id="due" label="Pay by" problem={tried && !due ? "Choose a date" : null}>{(props) => <input {...props} type="date" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
      <Button type="submit" className="col-span-2 h-12" disabled={add.isPending}>{add.isPending ? "Saving" : "Save bill"}</Button>
      {add.error && <div className="col-span-2"><Problem>{add.error.message}</Problem></div>}
    </form>
  );
}
