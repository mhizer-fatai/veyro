import { Plus, Trash2, Unlink } from "lucide-react";
import { useState, type FormEvent } from "react";
import { codeOf, type Send } from "../lib/api";
import { useChange, usePeople, type Employee, type EmployeeInvite } from "../lib/account";
import { formatRate, parseRate, shorten } from "../lib/payroll";
import { explain } from "../lib/tx";
import { cleanUsername, inviteMessage, usernameProblem } from "../lib/username";
import { Box, Button, Chip, dangerLook, field, Field, Group, Handle, More, Page, Problem, Title, WalletMark } from "../ui";
import { useAsk } from "../ui/Ask";
import { Copy, copyLink } from "../ui/Copy";
import { ReadError } from "./Runs";

type Draft = { username: string; fullName: string; department: string | null; taxBps: number };
type AddResult = { employee: Employee; invite: EmployeeInvite };

/** Who the business pays. The business adds a username, and the person links their own wallet to it. */
export function Employees() {
  const { data: people, error, refetch } = usePeople();
  const waiting = people?.filter((one) => one.claimStatus !== "CLAIMED").length ?? 0;
  return (
    <Page head={<Title>Employees</Title>} aside={<Add list={people ?? []} />}>
      {error ? <ReadError error={error} retry={refetch} />
        : !people ? <p className="text-muted" role="status">Reading your list</p>
        : <Group title={people.length === 0 ? "No employees yet" : `${people.length} ${people.length === 1 ? "employee" : "employees"}`} action={waiting > 0 && <p className="text-sm text-muted">{waiting} pending</p>}>
          {people.length === 0 ? <p className="py-5 text-muted">Add someone by username and name. Then send them the message, so they can claim it with their own wallet.</p>
            : <ul>{people.map((one) => <li key={one.id} className="border-t border-line first:border-0"><Edit person={one} /></li>)}</ul>}
        </Group>}
    </Page>
  );
}

/** The server keeps whoever was removed, with their username. Someone who comes back gets their old entry again. */
async function addPerson(send: Send, path: string, person: Draft): Promise<AddResult> {
  try {
    const created = await send<AddResult>("POST", `${path}/employees`, { ...person, department: person.department ?? undefined });
    if (created.invite?.token) return created;
    return send<AddResult>("POST", `${path}/employees/${created.employee.id}/claim-invite`);
  } catch (error) {
    if (codeOf(error) !== "username_taken") throw error;
    const { items } = await send<{ items: Employee[] }>("GET", `${path}/employees?status=INACTIVE&limit=100&search=${encodeURIComponent(person.username)}`);
    const old = items.find((one) => one.username === person.username);
    if (!old) throw error;
    const { username: _, ...rest } = person;
    await send("PATCH", `${path}/employees/${old.id}`, { ...rest, status: "ACTIVE" });
    return send<AddResult>("POST", `${path}/employees/${old.id}/claim-invite`);
  }
}

function Add({ list }: { list: Employee[] }) {
  const [draft, setDraft] = useState({ fullName: "", username: "", department: "", rate: "" });
  const [tried, setTried] = useState(false);
  const [added, setAdded] = useState<{ username: string; token: string } | null>(null);
  const [taken, setTaken] = useState("");
  const add = useChange<Draft>(addPerson);
  const username = cleanUsername(draft.username), rate = parseRate(draft.rate);
  const problems = {
    fullName: draft.fullName.trim() ? null : "Enter their name",
    username: usernameProblem(draft.username) ?? (list.some((one) => one.username === username) ? `@${username} is already on your list` : taken === username ? `@${username} is taken. Try another one.` : null),
    rate: rate === null ? "Enter 0 to 100" : null,
  };
  const show = (key: keyof typeof problems) => (tried ? problems[key] : null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setAdded(null);
    if (Object.values(problems).some(Boolean) || rate === null) return;
    add.mutate({ username, fullName: draft.fullName.trim(), department: draft.department.trim() || null, taxBps: rate }, {
      onSuccess: (result) => { const addedResult = result as AddResult; setDraft({ fullName: "", username: "", department: "", rate: draft.rate }); setTried(false); setAdded({ username, token: addedResult.invite.token }); },
      onError: (error) => codeOf(error) === "username_taken" && setTaken(username),
    });
  };
  const set = (patch: Partial<typeof draft>) => setDraft({ ...draft, ...patch });
  return (
    <Box data-part="block" title="Add an employee">
      <p className="text-muted">You choose a username. They link their own wallet to it, so you never type an address.</p>
      <form onSubmit={submit} noValidate className="mt-5 grid grid-cols-[1fr_6.5rem] items-start gap-3">
        <Field id="full-name" label="Full name" problem={show("fullName")} className="col-span-2">{(props) => <input {...props} value={draft.fullName} maxLength={120} autoComplete="off" onChange={(e) => set({ fullName: e.target.value })} />}</Field>
        <Field id="username" label="Username" problem={show("username")} className="col-span-2">{(props) => <Handle {...props} value={draft.username} onChange={(e) => set({ username: e.target.value })} />}</Field>
        <Field id="department" label="Department, optional">{(props) => <input {...props} value={draft.department} maxLength={80} autoComplete="off" onChange={(e) => set({ department: e.target.value })} />}</Field>
        <Field id="rate" label="Tax rate, %" problem={show("rate")}>{(props) => <input {...props} value={draft.rate} inputMode="decimal" autoComplete="off" onChange={(e) => set({ rate: e.target.value })} />}</Field>
        <Button type="submit" className="col-span-2 mt-1 h-12" disabled={add.isPending}>{!add.isPending && <Plus aria-hidden="true" />}{add.isPending ? "Saving" : "Add employee"}</Button>
      </form>
      {add.error && codeOf(add.error) !== "username_taken" && <div className="mt-4"><Problem>{explain(add.error)}</Problem></div>}
      {added && list.some((one) => one.username === added.username && one.claimStatus !== "CLAIMED") && <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 border-t border-line pt-3"><p role="status" className="font-medium">@{added.username} is added</p><Copy text={inviteMessage(added.username, added.token)} look={copyLink}>Copy private invite</Copy></div>}
    </Box>
  );
}

/** Issues a fresh single-use invite (revoking earlier unused links) and copies it. */
export function InviteCopy({ person }: { person: Employee }) {
  const issue = useChange<void>((send, path) => send<AddResult>("POST", `${path}/employees/${person.id}/claim-invite`));
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const copy = async () => {
    setState("idle");
    try {
      const result = await issue.mutateAsync() as AddResult;
      await navigator.clipboard.writeText(inviteMessage(person.username, result.invite.token));
      setState("done");
    } catch {
      setState("failed");
    }
  };
  return (
    <button type="button" className={copyLink} disabled={issue.isPending} onClick={() => void copy()}>
      <span role="status">{issue.isPending ? "Creating invite" : state === "done" ? "Copied new invite" : state === "failed" ? "Could not copy invite" : "Copy new private invite"}</span>
    </button>
  );
}

function Edit({ person }: { person: Employee }) {
  const ask = useAsk();
  const claimed = person.claimStatus === "CLAIMED";
  const [draft, setDraft] = useState({ fullName: person.fullName, username: person.username, department: person.department ?? "", rate: String(person.taxBps / 100) });
  const change = useChange<object>((send, path, patch) => send("PATCH", `${path}/employees/${person.id}`, patch));
  const release = useChange((send, path) => send("POST", `${path}/employees/${person.id}/release-claim`));
  const rate = parseRate(draft.rate), username = cleanUsername(draft.username), usernameWrong = claimed ? null : usernameProblem(draft.username);
  const patch = {
    ...(draft.fullName.trim() !== person.fullName && { fullName: draft.fullName.trim() }),
    ...(!claimed && username !== person.username && { username }),
    ...((draft.department.trim() || null) !== person.department && { department: draft.department.trim() || null }),
    ...(rate !== null && rate !== person.taxBps && { taxBps: rate }),
  };
  const busy = change.isPending || release.isPending, error = change.error ?? release.error;
  const id = (name: string) => `${name}-${person.id}`;
  const remove = async () => { if (await ask({ title: `Remove ${person.fullName}?`, note: "They no longer show up in new payrolls. What you already paid stays as it is.", yes: "Remove", danger: true })) change.mutate({ status: "INACTIVE" }); };
  const free = async () => { if (await ask({ title: `Release @${person.username}?`, note: `This unlinks the wallet ${shorten(person.walletAddress ?? "")}. You cannot pay ${person.fullName} until they claim again with a new private invite link. Do this if the wrong person claimed it, or if they lost their wallet.`, yes: "Release", danger: true })) release.mutate(); };
  return (
    <details className="group">
      <summary className="flex min-h-18 list-none items-center gap-3 py-2 [&::-webkit-details-marker]:hidden">
        {person.walletAddress ? <WalletMark address={person.walletAddress} /> : <span className="no-wallet" aria-hidden="true" />}
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{person.fullName}</span><span className="block truncate text-sm text-muted">@{person.username}{person.department && `, ${person.department}`}</span></span>
        <span className="hidden text-sm whitespace-nowrap text-muted sm:block">{formatRate(person.taxBps)} tax</span>
        <Chip tone={claimed ? "green" : "orange"}>{claimed ? "Claimed" : "Pending claim"}</Chip>
        <More />
      </summary>
      {claimed ? <p className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line text-sm text-muted">Gets paid in {shorten(person.walletAddress ?? "")}<button type="button" className={dangerLook} disabled={busy} onClick={free}><Unlink aria-hidden="true" />Release claim</button></p>
        : <p className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line text-sm text-muted">Awaiting @{person.username}. You can pay them once they claim it with a private invite link.<InviteCopy person={person} /></p>}
      <form onSubmit={(e) => { e.preventDefault(); if (Object.keys(patch).length) change.mutate(patch); }} noValidate className="grid grid-cols-[1fr_6.5rem] items-start gap-3 border-t border-line pt-4 pb-3">
        <Field id={id("name")} label="Full name" className="col-span-2">{(props) => <input {...props} className={`${field} mt-1`} value={draft.fullName} maxLength={120} autoComplete="off" aria-invalid={!draft.fullName.trim()} onChange={(e) => setDraft({ ...draft, fullName: e.target.value })} />}</Field>
        {!claimed && <Field id={id("username")} label="Username" problem={usernameWrong} className="col-span-2">{(props) => <Handle {...props} value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} />}</Field>}
        <Field id={id("department")} label="Department">{(props) => <input {...props} value={draft.department} maxLength={80} autoComplete="off" onChange={(e) => setDraft({ ...draft, department: e.target.value })} />}</Field>
        <Field id={id("rate")} label="Tax rate, %">{(props) => <input {...props} value={draft.rate} inputMode="decimal" autoComplete="off" aria-invalid={rate === null} onChange={(e) => setDraft({ ...draft, rate: e.target.value })} />}</Field>
        <div className="col-span-2 flex items-center justify-between gap-4">
          <button type="button" className={dangerLook} disabled={busy} onClick={remove}><Trash2 aria-hidden="true" />Remove</button>
          <Button type="submit" kind="quiet" disabled={busy || !Object.keys(patch).length || !draft.fullName.trim() || rate === null || !!usernameWrong}>{busy ? "Saving" : "Save"}</Button>
        </div>
        {error && <div className="col-span-2"><Problem>{explain(error)}</Problem></div>}
      </form>
    </details>
  );
}
