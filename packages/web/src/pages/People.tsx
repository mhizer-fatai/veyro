import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { Send } from "../lib/api";
import { useChange, usePeople, useVendors } from "../lib/company";
import { formatRate, parseRate, parseWallet, shorten } from "../lib/payroll";
import { explain } from "../lib/tx";
import { Box, Button, dangerLook, field, FieldError, Group, More, Page, Problem, Title, WalletMark } from "../ui";
import { WithCompany } from "../ui/Company";
import { Empty, ReadError } from "./Runs";

export const walletProblem = (text: string) => (text.trim().length === 42 ? "Check this address for a typo" : "Enter a wallet address");

type Entry = { id: string; walletAddress: string; name: string; rate: number };
type Patch = { name?: string; rate?: number; status?: "ACTIVE" | "INACTIVE" };
type Kind = {
  title: string; one: string; path: string; nameLabel: string; missing: string; note: string; empty: string;
  /** The server's names for the same fields. */
  body: (patch: Patch) => object;
};

const people: Kind = {
  title: "People", one: "person", path: "employees", nameLabel: "Name", missing: "Enter their name",
  note: "Names stay in your company's records. They never go on the blockchain.",
  empty: "Add who you pay, and each new payroll fills in by itself.",
  body: ({ name, rate, ...rest }) => ({ ...rest, ...(name !== undefined && { fullName: name }), ...(rate !== undefined && { taxBps: rate }) }),
};
const vendors: Kind = {
  title: "Vendors", one: "vendor", path: "vendors", nameLabel: "Business name", missing: "Enter the business name",
  note: "Names stay in your company's records. Wallets and tax rates go on the blockchain with each invoice.",
  empty: "Add a business you buy from, then create its invoices.",
  body: ({ name, rate, ...rest }) => ({ ...rest, ...(name !== undefined && { legalName: name }), ...(rate !== undefined && { whtBps: rate }) }),
};

export function People() {
  const { data, ...query } = usePeople();
  return <Directory kind={people} query={query} list={data?.map((p) => ({ ...p, name: p.fullName, rate: p.taxBps }))} />;
}

export function Vendors() {
  const { data, ...query } = useVendors();
  return <Directory kind={vendors} query={query} list={data?.map((v) => ({ ...v, name: v.legalName, rate: v.whtBps }))} />;
}

/** A list of who the company pays: people on payroll, or vendors on invoices. */
function Directory({ kind, list, query }: { kind: Kind; list?: Entry[]; query: { error: Error | null; refetch: () => unknown } }) {
  const head = <Title>{kind.title}</Title>;
  return (
    <WithCompany frame={head}>{({ role }) => {
      const canEdit = role !== "APPROVER";
      return (
        <Page head={head} aside={canEdit ? <Add kind={kind} list={list ?? []} /> : undefined}>
          {query.error ? <ReadError error={query.error} retry={() => void query.refetch()} />
            : !list ? <p className="text-muted" role="status">Reading your list</p>
            : list.length === 0 ? (canEdit ? <p className="px-1 text-muted">{kind.empty}</p> : <Empty title={`No ${kind.title.toLowerCase()} yet`}>The owner and makers keep this list.</Empty>)
            : <Group title={`${list.length} ${list.length === 1 ? kind.one : kind.title.toLowerCase()}`}><ul>{list.map((entry) => <li key={entry.id} className="border-t border-line first:border-0">{canEdit ? <Edit kind={kind} entry={entry} /> : <Row entry={entry} />}</li>)}</ul></Group>}
        </Page>
      );
    }}</WithCompany>
  );
}

const Row = ({ entry }: { entry: Entry }) => (
  <div className="flex min-h-18 min-w-0 flex-1 items-center gap-3">
    <WalletMark address={entry.walletAddress} />
    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{entry.name}</span><span className="block text-sm text-muted">{shorten(entry.walletAddress)}</span></span>
    <span className="text-right text-sm whitespace-nowrap text-muted">{formatRate(entry.rate)} tax</span>
  </div>
);

/** The server keeps whoever was removed, and takes each wallet once. So a wallet that comes back gets its old entry again. */
async function addEntry(send: Send, path: string, kind: Kind, entry: { name: string; walletAddress: string; rate: number }) {
  const { walletAddress, ...patch } = entry;
  for (const status of ["INACTIVE", "SUSPENDED"]) {
    for (let offset = 0; ; offset += 100) {
      const { items } = await send<{ items: { id: string; walletAddress: string }[] }>("GET", `${path}/${kind.path}?status=${status}&limit=100&offset=${offset}`);
      const known = items.find((item) => item.walletAddress === walletAddress.toLowerCase());
      if (known) return send("PATCH", `${path}/${kind.path}/${known.id}`, kind.body({ ...patch, status: "ACTIVE" }));
      if (items.length < 100) break;
    }
  }
  return send("POST", `${path}/${kind.path}`, { ...kind.body(patch), walletAddress });
}

function Add({ kind, list }: { kind: Kind; list: Entry[] }) {
  const [draft, setDraft] = useState({ name: "", wallet: "", rate: "" });
  const [tried, setTried] = useState(false);
  const add = useChange<{ name: string; walletAddress: string; rate: number }>((send, path, entry) => addEntry(send, path, kind, entry));
  const wallet = parseWallet(draft.wallet);
  const rate = parseRate(draft.rate);
  const errors = {
    name: draft.name.trim() ? null : kind.missing,
    wallet: !wallet ? walletProblem(draft.wallet) : list.some((p) => p.walletAddress === wallet.toLowerCase()) ? "This wallet is already on the list" : null,
    rate: rate === null ? "Enter 0 to 100" : null,
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (errors.name || errors.wallet || errors.rate || !wallet || rate === null) return;
    add.mutate({ name: draft.name.trim(), walletAddress: wallet, rate }, { onSuccess: () => { setDraft({ name: "", wallet: "", rate: draft.rate }); setTried(false); } });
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
      <h2 className="text-xl">Add a {kind.one}</h2>
      <p className="mt-1.5 text-muted">{kind.note}</p>
      <form onSubmit={submit} noValidate className="mt-5 grid grid-cols-[1fr_6.5rem] gap-3">
        {input("name", kind.nameLabel)}{input("rate", "Tax rate, %")}{input("wallet", "Wallet address", "col-span-2")}
        <Button type="submit" className="col-span-2 mt-1 h-12" disabled={add.isPending}>{!add.isPending && <Plus aria-hidden="true" />}{add.isPending ? "Saving" : `Add ${kind.one}`}</Button>
      </form>
      {add.error && <div className="mt-4"><Problem>{explain(add.error)}</Problem></div>}
    </Box>
  );
}

function Edit({ kind, entry }: { kind: Kind; entry: Entry }) {
  const [name, setName] = useState(entry.name);
  const [rate, setRate] = useState(String(entry.rate / 100));
  const change = useChange<Patch>((send, path, patch) => send("PATCH", `${path}/${kind.path}/${entry.id}`, kind.body(patch)));
  const bps = parseRate(rate);
  const same = name.trim() === entry.name && bps === entry.rate;
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && bps !== null) change.mutate({ name: name.trim(), rate: bps });
  };
  return (
    <details className="group">
      <summary className="flex list-none items-center gap-3 [&::-webkit-details-marker]:hidden"><Row entry={entry} /><More /></summary>
      <form onSubmit={save} noValidate className="grid grid-cols-[1fr_6.5rem] gap-3 border-t border-line pt-4 pb-3">
        <label className="text-sm font-medium">{kind.nameLabel}<input className={`${field} mt-1 font-normal`} value={name} maxLength={120} autoComplete="off" aria-invalid={!name.trim()} onChange={(e) => setName(e.target.value)} /></label>
        <label className="text-sm font-medium whitespace-nowrap">Tax rate, %<input className={`${field} mt-1 font-normal`} value={rate} inputMode="decimal" autoComplete="off" aria-invalid={bps === null} onChange={(e) => setRate(e.target.value)} /></label>
        <div className="col-span-2 flex items-center justify-between gap-4">
          <button type="button" className={dangerLook} disabled={change.isPending} onClick={() => window.confirm(`Remove ${entry.name}? What you already paid stays as it is.`) && change.mutate({ status: "INACTIVE" })}><Trash2 aria-hidden="true" />Remove</button>
          <Button type="submit" kind="quiet" disabled={change.isPending || same || !name.trim() || bps === null}>{change.isPending ? "Saving" : "Save"}</Button>
        </div>
        {change.error && <div className="col-span-2"><Problem>{explain(change.error)}</Problem></div>}
      </form>
    </details>
  );
}
