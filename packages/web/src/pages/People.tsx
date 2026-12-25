import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useChange, usePeople, type Employee } from "../lib/company";
import { formatRate, parseRate, parseWallet, shorten } from "../lib/payroll";
import { explain } from "../lib/tx";
import { Back, Box, Button, field, FieldError, More, Page, Problem, Title, WalletMark } from "../ui";
import { WithCompany } from "../ui/Company";
import { ReadError } from "./Runs";

const head = <><Back to="/app">Payroll</Back><Title>People</Title></>;
export const walletProblem = (text: string) => (text.trim().length === 42 ? "Check this address for a typo" : "Enter a wallet address");

export function People() {
  return <WithCompany art="queue" frame={head}>{(company) => <List canEdit={company.role !== "APPROVER"} />}</WithCompany>;
}

function List({ canEdit }: { canEdit: boolean }) {
  const people = usePeople();
  const list = people.data ?? [];
  return (
    <Page head={head} aside={canEdit ? <AddPerson people={list} /> : <Box data-part="block" className="py-6"><p className="text-muted">The people your company pays. The owner and payroll makers can change this list.</p></Box>}>
      {people.error ? <ReadError error={people.error} retry={people.refetch} />
        : people.isPending ? <p className="text-muted" role="status">Reading your people</p>
        : list.length > 0 && <Box className="py-1.5"><ul>{list.map((person) => <li key={person.id} className="border-t border-line first:border-0">{canEdit ? <Edit person={person} /> : <Row person={person} />}</li>)}</ul></Box>}
    </Page>
  );
}

const Row = ({ person }: { person: Employee }) => (
  <div className="flex min-h-18 min-w-0 flex-1 items-center gap-3">
    <WalletMark address={person.walletAddress} />
    <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{person.fullName}</span><span className="block text-sm text-muted">{shorten(person.walletAddress)}</span></span>
    <span className="text-right text-sm whitespace-nowrap text-muted">{formatRate(person.taxBps)} tax</span>
  </div>
);

function AddPerson({ people }: { people: Employee[] }) {
  const [draft, setDraft] = useState({ name: "", wallet: "", rate: "" });
  const [tried, setTried] = useState(false);
  const add = useChange<{ fullName: string; walletAddress: string; taxBps: number }>((send, path, person) => send("POST", `${path}/employees`, person));
  const wallet = parseWallet(draft.wallet);
  const rate = parseRate(draft.rate);
  const errors = {
    name: draft.name.trim() ? null : "Enter their name",
    wallet: !wallet ? walletProblem(draft.wallet) : people.some((p) => p.walletAddress === wallet.toLowerCase()) ? "This wallet is already on the list" : null,
    rate: rate === null ? "Enter 0 to 100" : null,
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (errors.name || errors.wallet || errors.rate || !wallet || rate === null) return;
    add.mutate({ fullName: draft.name.trim(), walletAddress: wallet, taxBps: rate }, { onSuccess: () => { setDraft({ name: "", wallet: "", rate: draft.rate }); setTried(false); } });
  };
  const input = (key: keyof typeof draft, label: string, extra = "") => (
    <div className={extra}>
      <label htmlFor={`add-${key}`} className="text-sm font-medium whitespace-nowrap">{label}</label>
      <input id={`add-${key}`} className={`${field} mt-1`} value={draft[key]} maxLength={key === "name" ? 120 : undefined} inputMode={key === "rate" ? "decimal" : "text"} autoComplete="off" spellCheck={false} disabled={add.isPending} aria-invalid={tried && !!errors[key]} aria-describedby={tried && errors[key] ? `add-${key}-error` : undefined} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
      {tried && errors[key] && <FieldError id={`add-${key}-error`}>{errors[key]}</FieldError>}
    </div>
  );
  return (
    <Box data-part="block" className="py-6">
      <h2 className="text-xl">Add a person</h2>
      <p className="mt-1.5 text-muted">Names stay in your company's records. They never go on the blockchain.</p>
      <form onSubmit={submit} noValidate className="mt-5 grid grid-cols-[1fr_6.5rem] gap-3">
        {input("name", "Name")}{input("rate", "Tax rate, %")}{input("wallet", "Wallet address", "col-span-2")}
        <Button type="submit" className="col-span-2 mt-1 h-12" disabled={add.isPending}>{!add.isPending && <Plus aria-hidden="true" />}{add.isPending ? "Saving" : "Add person"}</Button>
      </form>
      {add.error && <div className="mt-4"><Problem>{explain(add.error)}</Problem></div>}
    </Box>
  );
}

function Edit({ person }: { person: Employee }) {
  const [name, setName] = useState(person.fullName);
  const [rate, setRate] = useState(String(person.taxBps / 100));
  const change = useChange<{ fullName?: string; taxBps?: number; status?: "INACTIVE" }>((send, path, patch) => send("PATCH", `${path}/employees/${person.id}`, patch));
  const taxBps = parseRate(rate);
  const same = name.trim() === person.fullName && taxBps === person.taxBps;
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && taxBps !== null) change.mutate({ fullName: name.trim(), taxBps });
  };
  return (
    <details className="group">
      <summary className="flex list-none items-center gap-3 [&::-webkit-details-marker]:hidden"><Row person={person} /><More /></summary>
      <form onSubmit={save} noValidate className="grid grid-cols-[1fr_6.5rem] gap-3 border-t border-line pt-4 pb-3">
        <label className="text-sm font-medium">Name<input className={`${field} mt-1 font-normal`} value={name} maxLength={120} autoComplete="off" aria-invalid={!name.trim()} onChange={(e) => setName(e.target.value)} /></label>
        <label className="text-sm font-medium whitespace-nowrap">Tax rate, %<input className={`${field} mt-1 font-normal`} value={rate} inputMode="decimal" autoComplete="off" aria-invalid={taxBps === null} onChange={(e) => setRate(e.target.value)} /></label>
        <div className="col-span-2 flex items-center justify-between gap-4">
          <button type="button" className="h-11 text-sm text-muted underline underline-offset-4 hover:text-ink disabled:opacity-55" disabled={change.isPending} onClick={() => window.confirm(`Remove ${person.fullName} from your people? Past payrolls stay as they are.`) && change.mutate({ status: "INACTIVE" })}>Remove</button>
          <Button type="submit" kind="quiet" disabled={change.isPending || same || !name.trim() || taxBps === null}>{change.isPending ? "Saving" : "Save"}</Button>
        </div>
        {change.error && <div className="col-span-2"><Problem>{explain(change.error)}</Problem></div>}
      </form>
    </details>
  );
}
