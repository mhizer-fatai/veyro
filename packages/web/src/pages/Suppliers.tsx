import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { codeOf, type Send } from "../lib/api";
import { useChange, useCompany, useSuppliers, type Supplier } from "../lib/account";
import { formatRate, parseRate } from "../lib/payroll";
import { explain } from "../lib/tx";
import { cleanUsername, usernameProblem } from "../lib/username";
import { Box, Button, dangerLook, Field, Group, Handle, More, Page, Problem, Title, WalletMark } from "../ui";
import { useAsk } from "../ui/Ask";
import { ReadError } from "./Runs";

const parseDays = (text: string) => (/^\d{1,3}$/.test(text.trim()) && Number(text) <= 365 ? Number(text) : null);
const terms = (days: number) => (days === 0 ? "due at once" : `due in ${days} ${days === 1 ? "day" : "days"}`);

/** Other businesses on Veyro that this one buys from. Their username stands for their name and wallet. */
export function Suppliers() {
  const { data: suppliers, error, refetch } = useSuppliers();
  return (
    <Page head={<Title>Suppliers</Title>} aside={<Add list={suppliers ?? []} />}>
      {error ? <ReadError error={error} retry={refetch} />
        : !suppliers ? <p className="text-muted" role="status">Reading your list</p>
        : <Group title={suppliers.length === 0 ? "No suppliers yet" : `${suppliers.length} ${suppliers.length === 1 ? "supplier" : "suppliers"}`}>
          {suppliers.length === 0 ? <p className="py-5 text-muted">Ask a business you buy from for its Veyro username, then add it here. Your bills to them show up under their Get paid.</p>
            : <ul>{suppliers.map((one) => <li key={one.id} className="border-t border-line first:border-0"><Edit supplier={one} /></li>)}</ul>}
        </Group>}
    </Page>
  );
}

type Terms = { whtBps: number; paymentTermsDays: number };
/** The server keeps a supplier that was removed. One that comes back gets its old entry again. */
async function addSupplier(send: Send, path: string, { businessUsername, ...rest }: Terms & { businessUsername: string }) {
  try {
    return await send("POST", `${path}/vendors`, { businessUsername, ...rest });
  } catch (error) {
    if (codeOf(error) !== "conflict") throw error;
    const { items } = await send<{ items: Supplier[] }>("GET", `${path}/vendors?status=INACTIVE&limit=100&search=${encodeURIComponent(businessUsername)}`);
    const old = items.find((one) => one.businessUsername === businessUsername);
    if (!old) throw error;
    return send("PATCH", `${path}/vendors/${old.id}`, { ...rest, status: "ACTIVE" });
  }
}

function Add({ list }: { list: Supplier[] }) {
  const { company } = useCompany();
  const [draft, setDraft] = useState({ username: "", rate: "", days: "30" });
  const [tried, setTried] = useState(false);
  const [unknown, setUnknown] = useState("");
  const add = useChange<Terms & { businessUsername: string }>(addSupplier);
  const username = cleanUsername(draft.username), rate = parseRate(draft.rate), days = parseDays(draft.days);
  const problems = {
    username: usernameProblem(draft.username) ?? (username === company?.username ? "This is your own business" : list.some((one) => one.businessUsername === username) ? `@${username} is already on your list` : unknown === username ? `No business on Veyro uses @${username} yet. Check the spelling, or ask them to join as a business.` : null),
    rate: rate === null ? "Enter 0 to 100" : null,
    days: days === null ? "Enter 0 to 365" : null,
  };
  const show = (key: keyof typeof problems) => (tried ? problems[key] : null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean) || rate === null || days === null) return;
    add.mutate({ businessUsername: username, whtBps: rate, paymentTermsDays: days }, {
      onSuccess: () => { setDraft({ ...draft, username: "" }); setTried(false); },
      onError: (error) => codeOf(error) === "business_not_found" && setUnknown(username),
    });
  };
  return (
    <Box data-part="block" className="py-6">
      <h2 className="text-xl">Add a supplier</h2>
      <p className="mt-1.5 text-muted">Use their business username. Veyro fills in their name and wallet.</p>
      <form onSubmit={submit} noValidate className="mt-5 grid grid-cols-2 items-start gap-3">
        <Field id="username" label="Business username" problem={show("username")} className="col-span-2">{(props) => <Handle {...props} value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} />}</Field>
        <Field id="rate" label="Withholding tax, %" problem={show("rate")}>{(props) => <input {...props} value={draft.rate} inputMode="decimal" autoComplete="off" onChange={(e) => setDraft({ ...draft, rate: e.target.value })} />}</Field>
        <Field id="days" label="Days to pay" problem={show("days")}>{(props) => <input {...props} value={draft.days} inputMode="numeric" autoComplete="off" onChange={(e) => setDraft({ ...draft, days: e.target.value })} />}</Field>
        <Button type="submit" className="col-span-2 mt-1 h-12" disabled={add.isPending}>{!add.isPending && <Plus aria-hidden="true" />}{add.isPending ? "Saving" : "Add supplier"}</Button>
      </form>
      {add.error && codeOf(add.error) !== "business_not_found" && <div className="mt-4"><Problem>{explain(add.error)}</Problem></div>}
    </Box>
  );
}

function Edit({ supplier }: { supplier: Supplier }) {
  const ask = useAsk();
  const [draft, setDraft] = useState({ rate: String(supplier.whtBps / 100), days: String(supplier.paymentTermsDays) });
  const change = useChange<Partial<Terms> & { status?: "INACTIVE" }>((send, path, patch) => send("PATCH", `${path}/vendors/${supplier.id}`, patch));
  const rate = parseRate(draft.rate), days = parseDays(draft.days);
  const same = rate === supplier.whtBps && days === supplier.paymentTermsDays;
  const save = (e: FormEvent) => { e.preventDefault(); if (rate !== null && days !== null) change.mutate({ whtBps: rate, paymentTermsDays: days }); };
  const remove = async () => { if (await ask({ title: `Remove ${supplier.legalName}?`, note: "You can no longer create bills for them. Bills you already made stay as they are.", yes: "Remove", danger: true })) change.mutate({ status: "INACTIVE" }); };
  return (
    <details className="group">
      <summary className="flex min-h-18 list-none items-center gap-3 py-2 [&::-webkit-details-marker]:hidden">
        <WalletMark address={supplier.walletAddress ?? supplier.id} />
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{supplier.legalName}</span><span className="block truncate text-sm text-muted">@{supplier.businessUsername}</span></span>
        <span className="text-right text-sm text-muted"><span className="block">{formatRate(supplier.whtBps)} tax</span><span className="block">{terms(supplier.paymentTermsDays)}</span></span>
        <More />
      </summary>
      <form onSubmit={save} noValidate className="grid grid-cols-2 gap-3 border-t border-line pt-4 pb-3">
        <Field id={`rate-${supplier.id}`} label="Withholding tax, %">{(props) => <input {...props} value={draft.rate} inputMode="decimal" autoComplete="off" aria-invalid={rate === null} onChange={(e) => setDraft({ ...draft, rate: e.target.value })} />}</Field>
        <Field id={`days-${supplier.id}`} label="Days to pay">{(props) => <input {...props} value={draft.days} inputMode="numeric" autoComplete="off" aria-invalid={days === null} onChange={(e) => setDraft({ ...draft, days: e.target.value })} />}</Field>
        <div className="col-span-2 flex items-center justify-between gap-4">
          <button type="button" className={dangerLook} disabled={change.isPending} onClick={remove}><Trash2 aria-hidden="true" />Remove</button>
          <Button type="submit" kind="quiet" disabled={change.isPending || same || rate === null || days === null}>{change.isPending ? "Saving" : "Save"}</Button>
        </div>
        {change.error && <div className="col-span-2"><Problem>{explain(change.error)}</Problem></div>}
      </form>
    </details>
  );
}
