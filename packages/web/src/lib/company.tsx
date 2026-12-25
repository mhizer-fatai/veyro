import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { useConnection, usePublicClient, useSignMessage } from "wagmi";
import { invoicePayAbi, payrollVaultAbi } from "../generated/abi";
import { server, ServerError, type Send } from "./api";
import { CHAIN_ID, INVOICES, VAULT } from "./chain";
import type { LogEntry } from "./dashboard";
import { INVOICE, missingInvoicePosts, type InvoiceRecord } from "./invoices";
import { RUN, shorten, type RunState } from "./payroll";
import { missingPosts, type RunRecord } from "./records";
import { useCompanyRole, useRunTxs, useTxs, type Invoice } from "./runs";

export type Role = "OWNER" | "APPROVER" | "OPS_ADMIN" | "WORKER" | "VENDOR" | "AUDITOR";
export type Member = { userId: string; walletAddress: string; role: Role; status: "ACTIVE" | "INVITED" | "REVOKED" };
export type Employee = { id: string; walletAddress: string; fullName: string; taxBps: number; status: string };
export type Vendor = { id: string; walletAddress: string; legalName: string; whtBps: number; paymentTermsDays: number; status: string };
type Organization = { id: string; name: string; role: Role; createdBy: string | null };
export type Company = { id: string; name: string; role: Role };

/** Roles that run payroll. Everyone else reads their own payslip and needs no company screen. */
const runsPayroll = (role: Role) => role === "OWNER" || role === "APPROVER" || role === "OPS_ADMIN";
export const roleNames: Partial<Record<Role, string>> = { OWNER: "Owner", APPROVER: "Approver", OPS_ADMIN: "Maker" };

type Login = { token: string; userId: string; address: string; endsAt: number };
type SignIn = { login: Login | null; send: Send; signIn: () => void; signOut: () => void; isPending: boolean; error: Error | null };
const SignInContext = createContext<SignIn | null>(null);

const KEY = "veyro.login"; // this tab only, gone when it closes
function saved(): Login | null {
  try {
    const login = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Login | null;
    return login && login.endsAt > Date.now() ? login : null;
  } catch {
    return null;
  }
}

/** Signing in proves to the server which wallet this is. It opens names, roles and approvals. It cannot move money or read an amount. */
export function SignInProvider({ children }: { children: ReactNode }) {
  const { address } = useConnection();
  const queries = useQueryClient();
  const { mutateAsync: sign } = useSignMessage();
  const [stored, setStored] = useState(saved);
  const login = stored && stored.address === address?.toLowerCase() ? stored : null;

  const keep = useCallback((next: Login | null) => {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
    setStored(next);
    if (!next) queries.removeQueries({ queryKey: ["company"] });
  }, [queries]);

  useEffect(() => {
    if (!login) return;
    const timer = setTimeout(() => keep(null), login.endsAt - Date.now());
    return () => clearTimeout(timer);
  }, [login, keep]);

  const token = login?.token;
  const send = useCallback<Send>(async (method, path, body) => {
    try {
      return await server(token)(method, path, body);
    } catch (error) {
      if (error instanceof ServerError && error.status === 401) keep(null);
      throw error;
    }
  }, [token, keep]);

  const { mutate, isPending, error } = useMutation({
    mutationFn: async (wallet: Address) => {
      const { message } = await server()<{ message: string }>("GET", `/auth/nonce?address=${wallet}`);
      const signature = await sign({ message, account: wallet });
      const { token, expiresIn, user } = await server()<{ token: string; expiresIn: number; user: { id: string } }>("POST", "/auth/verify", { message, signature });
      keep({ token, userId: user.id, address: wallet.toLowerCase(), endsAt: Date.now() + expiresIn * 1000 });
    },
  });

  return <SignInContext.Provider value={{ login, send, signIn: () => address && mutate(address), signOut: () => keep(null), isPending, error }}>{children}</SignInContext.Provider>;
}

export function useSignIn() {
  const signIn = useContext(SignInContext);
  if (!signIn) throw new Error("useSignIn needs SignInProvider");
  return signIn;
}

/**
 * The company behind the payroll contract, for a wallet that helps to run it.
 * Anyone can create a company on the server and add any wallet to it, so its name proves nothing.
 * Only the one created by the wallet that owns the contract counts.
 */
export function useCompany() {
  const { login, send } = useSignIn();
  const { address } = useConnection();
  const { owner } = useCompanyRole(address);
  const query = useQuery({
    queryKey: ["company", "mine", login?.userId, owner],
    enabled: !!login && !!owner,
    queryFn: async (): Promise<Company | null> => {
      const { organizations } = await send<{ organizations: Organization[] }>("GET", "/orgs");
      for (const { id, name, role, createdBy } of organizations) {
        if (!runsPayroll(role)) continue;
        const { members } = await send<{ members: Member[] }>("GET", `/orgs/${id}/members`);
        if (members.some((m) => m.userId === createdBy && m.walletAddress.toLowerCase() === owner!.toLowerCase())) return { id, name, role };
      }
      return null;
    },
  });
  return { ...query, company: query.data ?? undefined, isLoading: !!login && query.isPending };
}

/** A list or a page of the company, read from the server. */
function useCompanyData<T>(what: string, read: (send: Send, path: string) => Promise<T>, watch = false) {
  const { send } = useSignIn();
  const { company } = useCompany();
  return useQuery({ queryKey: ["company", company?.id, what], enabled: !!company, queryFn: () => read(send, `/orgs/${company!.id}`), refetchInterval: watch ? 15_000 : false });
}

/** The server hands out lists 100 at a time. */
async function readAll<T>(send: Send, path: string) {
  const all: T[] = [];
  for (;;) {
    const { items, total } = await send<{ items: T[]; total: number }>("GET", `${path}${path.includes("?") ? "&" : "?"}limit=100&offset=${all.length}`);
    all.push(...items);
    if (all.length >= total || items.length === 0) return all;
  }
}

export const usePeople = () => useCompanyData("people", (send, path) => readAll<Employee>(send, `${path}/employees?status=ACTIVE`));
export const useVendors = () => useCompanyData("vendors", (send, path) => readAll<Vendor>(send, `${path}/vendors?status=ACTIVE`));
export const useTeam = () => useCompanyData("team", async (send, path) => (await send<{ members: Member[] }>("GET", `${path}/members`)).members.filter((m) => m.status === "ACTIVE" && runsPayroll(m.role)));
/** `watch` looks again every 15 seconds, for a page that waits for somebody else. */
export const useRecords = (watch = false) => useCompanyData("runs", async (send, path) => new Map((await readAll<RunRecord>(send, `${path}/payroll-runs`)).map((run) => [run.onchainRunId, run])), watch);

export const useInvoiceRecords = (watch = false) => useCompanyData("invoices", async (send, path) => new Map((await readAll<InvoiceRecord>(send, `${path}/invoices`)).map((record) => [record.onchainInvoiceId, record])), watch);

/** The company's log, newest first. It never holds an amount. A page that shows only the start asks for only that. */
export const useLog = (all = false) => useCompanyData(all ? "log-all" : "log", async (send, path) => (all ? readAll<LogEntry>(send, `${path}/audit-log`) : (await send<{ items: LogEntry[] }>("GET", `${path}/audit-log?limit=60`)).items), true);

/** The invoices sent by the wallet that signed in, with the number and date the company wrote down. */
export function useMyInvoiceRecords() {
  const { login, send } = useSignIn();
  return useQuery({ queryKey: ["company", "my-invoices", login?.userId], enabled: !!login, queryFn: async () => new Map((await send<{ items: InvoiceRecord[] }>("GET", "/me/invoices")).items.map((record) => [record.onchainInvoiceId, record])) });
}

/** The name behind a wallet, for the company only. Everyone else sees the address. */
export function useNames() {
  const { data: people } = usePeople();
  const { data: vendors } = useVendors();
  return (wallet: string) => people?.find((person) => person.walletAddress === wallet.toLowerCase())?.fullName ?? vendors?.find((vendor) => vendor.walletAddress === wallet.toLowerCase())?.legalName;
}

/** One change on the server. What the company screens show is read again after it. */
export function useChange<Input = void>(change: (send: Send, path: string, input: Input) => Promise<unknown>) {
  const { send } = useSignIn();
  const { company } = useCompany();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (input: Input) => {
      if (!company) throw new Error("Sign in first.");
      return change(send, `/orgs/${company.id}`, input);
    },
    onSettled: () => queries.invalidateQueries({ queryKey: ["company"] }),
  });
}

const low = (value: string) => value.toLowerCase() as Hex;

/** Writes a payroll that is already on the chain into the company's records, and asks for approval. It reads the references back from the contract, so the records match the chain. */
async function addRecord(send: Send, path: string, client: PublicClient, id: Hex, people: Employee[], tx?: Hex) {
  const call = { address: VAULT, abi: payrollVaultAbi, args: [id] } as const;
  const [run, slips] = await Promise.all([client.readContract({ ...call, functionName: "getRun" }), client.readContract({ ...call, functionName: "getPayslips" })]);
  if (run.status === RUN.NONE) throw new Error("The network does not show this payroll yet. Try again in a moment.");
  const { run: record } = await send<{ run: RunRecord }>("POST", `${path}/payroll-runs`, {
    onchainRunId: low(id),
    label: run.label,
    ...(tx && { txHashCreated: low(tx) }),
    totalGrossHandle: low(run.totalGross),
    totalTaxHandle: low(run.totalTax),
    totalNetHandle: low(run.totalNet),
    withinBudgetHandle: low(run.withinBudget),
    payslips: slips.map((slip) => {
      const employee = people.find((person) => person.walletAddress === slip.employee.toLowerCase());
      return { ...(employee && { employeeId: employee.id }), walletAddress: low(slip.employee), taxBps: slip.taxBps, grossHandle: low(slip.gross), taxHandle: low(slip.tax), netHandle: low(slip.net) };
    }),
  });
  await send("POST", `${path}/payroll-runs/${record.id}/submit`);
}

export function useAddRecord() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const people = usePeople();
  return useChange<{ id: Hex; tx?: Hex }>((send, path, { id, tx }) => addRecord(send, path, client as PublicClient, id, people.data ?? [], tx));
}

/** Sends the server the steps it has not heard of. `posts` is null while the network does not show a transaction yet. */
function useCatchUp(what: "runs" | "invoices", posts: { path: string; body: object }[] | null) {
  const { send } = useSignIn();
  const { company } = useCompany();
  const queries = useQueryClient();
  const lost = posts === null;
  useEffect(() => {
    if (!lost) return;
    const timer = setInterval(() => void queries.invalidateQueries({ queryKey: ["activity"] }), 5000);
    return () => clearInterval(timer);
  }, [lost, queries]);
  return useQuery({
    queryKey: ["company", company?.id, "catch-up", posts?.map((post) => post.path)],
    enabled: !!company && !!posts?.length,
    retry: 2,
    staleTime: Infinity,
    queryFn: async () => {
      for (const { path, body } of posts!) await send("POST", `/orgs/${company!.id}/${what === "runs" ? "payroll-runs" : what}/${path}`, body);
      await queries.invalidateQueries({ queryKey: ["company", company!.id, what] });
      return true;
    },
  });
}

/** The company's record of one run. While the chain is ahead of it, this catches the record up. */
export function useRecord(id: Hex, run?: RunState) {
  const { login } = useSignIn();
  const { company } = useCompany();
  const [watch, setWatch] = useState(false);
  const records = useRecords(watch);
  const record = records.data?.get(low(id));
  useEffect(() => setWatch(record?.status === "AWAITING_APPROVAL"), [record?.status]);
  const txs = useRunTxs(id);
  const posts = run && record ? missingPosts(run, record, txs) : [];
  const catchUp = useCatchUp("runs", posts && posts.map((post) => ({ ...post, path: `${record!.id}/${post.path}` })));
  return {
    record,
    isMine: !!record && record.createdBy === login?.userId,
    isLoading: !!company && records.isPending,
    error: records.error ?? catchUp.error,
    refetch: () => void (records.error ? records.refetch() : catchUp.refetch()),
  };
}

/** The company's records of these invoices. While the chain is ahead of them, the owner's visit catches them up: only the owner pays and cancels. */
export function useInvoiceBook(invoices: readonly Pick<Invoice, "id" | "status">[]) {
  const { login } = useSignIn();
  const { company } = useCompany();
  const [watch, setWatch] = useState(false);
  const records = useInvoiceRecords(watch);
  const txs = useTxs();
  const recordOf = (id: Hex) => records.data?.get(low(id));
  const waits = invoices.some(({ id }) => recordOf(id)?.status === "PENDING_APPROVAL");
  useEffect(() => setWatch(waits), [waits]);
  const posts = invoices.map(({ id, status }) => { const record = recordOf(id); return record ? missingInvoicePosts(status, record, txs?.get(id) ?? {}) : []; });
  const catchUp = useCatchUp("invoices", company?.role !== "OWNER" ? [] : posts.some((post) => post === null) ? null : posts.flatMap((post) => post!));
  return {
    recordOf,
    isMine: (id: Hex) => { const record = recordOf(id); return !!record && record.createdBy === login?.userId; },
    isLoading: !!company && records.isPending,
    error: records.error ?? catchUp.error,
    refetch: () => void (records.error ? records.refetch() : catchUp.refetch()),
  };
}

/** What to call an invoice: its number and vendor for the company, the vendor's wallet for everyone else. */
export function useInvoiceName() {
  const { data } = useInvoiceRecords();
  const nameOf = useNames();
  return (invoice: Pick<Invoice, "id" | "vendor">) => {
    const number = data?.get(low(invoice.id))?.invoiceNumber, from = nameOf(invoice.vendor) ?? shorten(invoice.vendor);
    return number ? `${number}, ${from}` : `Invoice from ${from}`;
  };
}

export type InvoiceDetails = { id: Hex; vendorId: string; invoiceNumber: string; dueDate: string; tx?: Hex };
/** Writes an invoice that is already on the chain into the company's records, and asks for approval. The references come back from the contract. */
export function useAddInvoiceRecord() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  return useChange<InvoiceDetails>(async (send, path, { id, tx, ...details }) => {
    const invoice = await client!.readContract({ address: INVOICES, abi: invoicePayAbi, functionName: "getInvoice", args: [id] });
    if (invoice.status === INVOICE.NONE) throw new Error("The network does not show this invoice yet. Try again in a moment.");
    const { invoice: record } = await send<{ invoice: InvoiceRecord }>("POST", `${path}/invoices`, {
      ...details,
      onchainInvoiceId: low(id),
      referenceHash: low(invoice.referenceHash),
      whtBps: invoice.whtBps,
      ...(tx && { txHashCreated: low(tx) }),
      amountHandle: low(invoice.amount),
      whtHandle: low(invoice.wht),
      netHandle: low(invoice.net),
    });
    await send("POST", `${path}/invoices/${record.id}/submit`);
  });
}

/** Asks for approval of a payroll or an invoice, or answers. */
const useDecision = (entityType: "PAYROLL_RUN" | "INVOICE") =>
  useChange<{ record: { id: string }; decision: "APPROVE" | "REJECT" }>(async (send, path, { record, decision }) => {
    const { items } = await send<{ items: { id: string }[] }>("GET", `${path}/approvals?status=PENDING&entityType=${entityType}&entityId=${record.id}`);
    if (!items[0]) throw new Error("Someone has already answered this.");
    await send("POST", `${path}/approvals/${items[0].id}/decision`, { decision });
  });
export const useDecide = () => useDecision("PAYROLL_RUN");
export const useDecideInvoice = () => useDecision("INVOICE");
export const useAskApproval = () => useChange<{ id: string }>((send, path, record) => send("POST", `${path}/payroll-runs/${record.id}/submit`));
export const useAskInvoiceApproval = () => useChange<{ id: string }>((send, path, record) => send("POST", `${path}/invoices/${record.id}/submit`));

/** Names the company. Its contract addresses go with it, so the server's indexer can match them. */
export function useCreateCompany() {
  const { send } = useSignIn();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const { organization } = await send<{ organization: Organization }>("POST", "/orgs", { name });
      await send("PATCH", `/orgs/${organization.id}`, { payrollVaultAddress: VAULT, invoicePayAddress: INVOICES });
    },
    onSettled: () => queries.invalidateQueries({ queryKey: ["company"] }),
  });
}

export type GasStatus = { enabled: boolean; minBalanceWei: string; nextEligibleAt: string | null };
/** Test BNB for network fees, handed out by the server once a day. */
export function useGas() {
  const { login, send } = useSignIn();
  const queries = useQueryClient();
  const status = useQuery({ queryKey: ["company", "gas", login?.userId], enabled: !!login, queryFn: () => send<GasStatus>("GET", "/relayer/status") });
  const ask = useMutation({ mutationFn: () => send<{ status: "sent" | "sufficient" }>("POST", "/relayer/gas", {}), onSettled: () => queries.invalidateQueries({ queryKey: ["company", "gas"] }) });
  return { status: status.data, ask };
}
