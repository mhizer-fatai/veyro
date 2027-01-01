import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { useConnection, usePublicClient, useSignMessage, useSwitchChain } from "wagmi";
import { invoicePayAbi, payrollVaultAbi, veyroVaultsAbi } from "../generated/abi";
import { server, ServerError, type Send } from "./api";
import { CHAIN_ID, VEYRO_VAULTS } from "./chain";
import { INVOICE, missingInvoicePosts, type IncomingRecord, type InvoiceRecord } from "./invoices";
import { RUN, type RunState } from "./payroll";
import { missingPosts, type RunRecord } from "./records";
import { useRunTxs, useTxs, type Invoice } from "./runs";
import { useSend } from "./tx";
import { clearPersistedCache } from "./cache";

export type Side = "business" | "employee";
/** A business and its public name on Veyro. Other businesses use the username to pay it. Its own two vaults are created through VeyroVaults. */
export type Company = { id: string; name: string; username: string; countryCode: string; payrollVaultAddress: string | null; invoicePayAddress: string | null; payrollVaultCreatedBlock?: number | null; invoicePayCreatedBlock?: number | null };
export type Employee = { id: string; username: string; walletAddress: string | null; claimStatus: "CLAIMED" | "PENDING_CLAIM"; fullName: string; email: string | null; department: string | null; taxTemplateCode: string; taxBps: number; status: string };
export type EmployeeInvite = { token: string; expiresAt: string };
export type Supplier = { id: string; businessUsername: string; legalName: string; walletAddress: string | null; whtBps: number; paymentTermsDays: number; contactEmail: string | null; status: string };
/** Where the person who signed in gets paid, and the employer's payroll vault that holds their payslips. */
export type Job = { employeeId: string; orgId?: string; orgName: string; username: string; fullName: string; payrollVaultAddress?: string | null; payrollVaultCreatedBlock?: number | null };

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

/** Signing in proves to the server which wallet this is. It opens the account, names and records. It cannot move money or read an amount. */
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
    if (!next) {
      queries.removeQueries({ queryKey: ["company"] });
      queries.removeQueries({ queryKey: ["activity"] });
      clearPersistedCache();
    }
  }, [queries]);

  const previousAddress = useRef<string | undefined>(undefined);
  useEffect(() => {
    const current = address?.toLowerCase();
    if (previousAddress.current && previousAddress.current !== current) {
      queries.removeQueries({ queryKey: ["company"] });
      queries.removeQueries({ queryKey: ["activity"] });
      clearPersistedCache();
    }
    previousAddress.current = current;
  }, [address, queries]);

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

/** The business this wallet runs. */
export function useCompany() {
  const { login, send } = useSignIn();
  const query = useQuery({ queryKey: ["company", "mine", login?.userId], enabled: !!login, queryFn: async () => (await send<{ organizations: Company[] }>("GET", "/orgs")).organizations[0] ?? null });
  return { ...query, company: query.data ?? undefined };
}

const SIDE = "veyro.side"; // which kind of account this browser used last, nothing else
const lastSide = (): Side | undefined => { try { const side = localStorage.getItem(SIDE); return side === "business" || side === "employee" ? side : undefined; } catch { return undefined; } };
const SideContext = createContext<{ wanted?: Side; want: (side?: Side) => void } | null>(null);

/** Remembers whether this browser is used for a business or by an employee. One wallet can have both accounts. */
export function SideProvider({ children }: { children: ReactNode }) {
  const [wanted, setWanted] = useState(lastSide);
  const want = useCallback((side?: Side) => {
    try { if (side) localStorage.setItem(SIDE, side); else localStorage.removeItem(SIDE); } catch { /* private browsing: remembered for this visit */ }
    setWanted(side);
  }, []);
  return <SideContext.Provider value={{ wanted, want }}>{children}</SideContext.Provider>;
}

/** The account on screen: a business, an employee, or none yet. */
export function useAccount() {
  const side = useContext(SideContext);
  if (!side) throw new Error("useAccount needs SideProvider");
  const { login, send } = useSignIn();
  const mine = useCompany();
  const work = useQuery({ queryKey: ["company", "jobs", login?.userId], enabled: !!login, queryFn: async () => (await send<{ items: Job[] }>("GET", "/me/employee")).items });
  const jobs = work.data ?? [];
  const has = { business: !!mine.company, employee: jobs.length > 0 };
  const now: Side | undefined = side.wanted && has[side.wanted] ? side.wanted : has.business ? "business" : has.employee ? "employee" : undefined;
  const failed = [mine, work].find((query) => query.error);
  return { ...side, side: now, has, company: mine.company, jobs, isLoading: !!login && (mine.isPending || work.isPending), error: failed?.error ?? null, refetch: () => void failed?.refetch() };
}

/** A list or a page of the company, read from the server. */
function useCompanyData<T>(what: string, read: (send: Send, path: string) => Promise<T>) {
  const { send } = useSignIn();
  const { company } = useCompany();
  return useQuery({ queryKey: ["company", company?.id, what], enabled: !!company, queryFn: () => read(send, `/orgs/${company!.id}`) });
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
export const useSuppliers = () => useCompanyData("vendors", (send, path) => readAll<Supplier>(send, `${path}/vendors?status=ACTIVE`));
export const useRecords = () => useCompanyData("runs", async (send, path) => new Map((await readAll<RunRecord>(send, `${path}/payroll-runs`)).map((run) => [run.onchainRunId, run])));
export const useInvoiceRecords = () => useCompanyData("invoices", async (send, path) => new Map((await readAll<InvoiceRecord>(send, `${path}/invoices`)).map((record) => [record.onchainInvoiceId, record])));
/** The bills other businesses have to pay to this one, newest first. */
export const useGetPaid = () => useCompanyData("get-paid", (send, path) => readAll<IncomingRecord>(send, `${path}/get-paid`));

/** The name behind a wallet, for the business only. Everyone else sees the address. */
export function useNames() {
  const { data: people } = usePeople();
  const { data: suppliers } = useSuppliers();
  return (wallet: string) => people?.find((person) => person.walletAddress === wallet.toLowerCase())?.fullName ?? suppliers?.find((one) => one.walletAddress === wallet.toLowerCase())?.legalName;
}

/** One change on the server. What the screens show is read again after it. */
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

/** Writes a payroll that is already on the chain into the business's records, where the owner then confirms it. It reads the references back from the contract, so the records match the chain. */
async function addRecord(send: Send, path: string, client: PublicClient, vault: Address, id: Hex, people: Employee[], tx?: Hex) {
  const call = { address: vault, abi: payrollVaultAbi, args: [id] } as const;
  const [run, slips] = await Promise.all([client.readContract({ ...call, functionName: "getRun" }), client.readContract({ ...call, functionName: "getPayslips" })]);
  if (run.status === RUN.NONE) throw new Error("The network does not show this payroll yet. Try again in a moment.");
  const ids = slips.map((slip) => people.find((person) => person.walletAddress === slip.employee.toLowerCase())?.id);
  if (ids.includes(undefined)) throw new Error("Someone in this payroll has not claimed a username with you, so it cannot go into your records. Cancel it and create a new one.");
  await send("POST", `${path}/payroll-runs`, {
    onchainRunId: low(id),
    label: run.label,
    ...(tx && { txHashCreated: low(tx) }),
    totalGrossHandle: low(run.totalGross),
    totalTaxHandle: low(run.totalTax),
    totalNetHandle: low(run.totalNet),
    withinBudgetHandle: low(run.withinBudget),
    payslips: slips.map((slip, i) => ({ employeeId: ids[i], grossHandle: low(slip.gross), taxHandle: low(slip.tax), netHandle: low(slip.net) })),
  });
}

export function useAddRecord() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const people = usePeople();
  const { company } = useCompany();
  return useChange<{ id: Hex; tx?: Hex }>((send, path, { id, tx }) => {
    const vault = company?.payrollVaultAddress as Address | null | undefined;
    if (!vault) throw new Error("Create your vaults first.");
    return addRecord(send, path, client as PublicClient, vault, id, people.data ?? [], tx);
  });
}

/**
 * Sends the server the steps it has not heard of. `posts` is null while the network does not
 * show a transaction yet. `stamp` is the record state the posts were worked out from: when the
 * records change (for example because the chain indexer recorded the step first), the query
 * runs again for the new state instead of keeping the old answer.
 */
function useCatchUp(what: "runs" | "invoices", posts: { path: string; body: object }[] | null, stamp = "") {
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
    queryKey: ["company", company?.id, "catch-up", what, stamp, posts?.map((post) => post.path)],
    enabled: !!company && !!posts?.length,
    retry: 2,
    staleTime: Infinity,
    queryFn: async () => {
      for (const { path, body } of posts!) {
        try {
          await send("POST", `/orgs/${company!.id}/${what === "runs" ? "payroll-runs" : what}/${path}`, body);
        } catch (error) {
          // 409 means the step is already recorded (the chain indexer or another tab got there
          // first). That is the outcome this call wanted, not a failure to retry.
          if (!(error instanceof ServerError && error.status === 409)) throw error;
        }
      }
      await queries.invalidateQueries({ queryKey: ["company", company!.id, what] });
      return true;
    },
  });
}

/** The business's record of one run. While the chain is ahead of it, this catches the record up. */
export function useRecord(id: Hex, run?: RunState) {
  const { company } = useCompany();
  const records = useRecords();
  const record = records.data?.get(low(id));
  const txs = useRunTxs(id);
  const posts = run && record ? missingPosts(run, record, txs) : [];
  const stamp = record ? `${record.status}:${record.budgetPassed}:${record.txHashBudgetRequested ?? ""}` : "";
  const catchUp = useCatchUp("runs", posts && posts.map((post) => ({ ...post, path: `${record!.id}/${post.path}` })), stamp);
  return {
    record,
    isLoading: !!company && records.isPending,
    error: records.error ?? catchUp.error,
    refetch: () => void (records.error ? records.refetch() : catchUp.refetch()),
  };
}

/** The business's records of these bills. While the chain is ahead of them, this catches them up. */
export function useInvoiceBook(invoices: readonly Pick<Invoice, "id" | "status">[]) {
  const { company } = useCompany();
  const records = useInvoiceRecords();
  const txs = useTxs();
  const recordOf = (id: Hex) => records.data?.get(low(id));
  const posts = invoices.map(({ id, status }) => { const record = recordOf(id); return record ? missingInvoicePosts(status, record, txs?.get(id) ?? {}) : []; });
  const stamp = invoices.map(({ id }) => recordOf(id)?.status ?? "").join(",");
  const catchUp = useCatchUp("invoices", posts.some((post) => post === null) ? null : posts.flatMap((post) => post!), stamp);
  return {
    recordOf,
    isLoading: !!company && records.isPending,
    error: records.error ?? catchUp.error,
    refetch: () => void (records.error ? records.refetch() : catchUp.refetch()),
  };
}

export type InvoiceDetails = { id: Hex; vendorId: string; invoiceNumber: string; dueDate: string; tx?: Hex; referenceSalt?: Hex };
/** Writes a bill that is already on the chain into the business's records, where the owner then confirms it. The references come back from the contract. */
export function useAddInvoiceRecord() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { company } = useCompany();
  return useChange<InvoiceDetails>(async (send, path, { id, tx, ...details }) => {
    const invoices = company?.invoicePayAddress as Address | null | undefined;
    if (!invoices) throw new Error("Create your vaults first.");
    const invoice = await client!.readContract({ address: invoices, abi: invoicePayAbi, functionName: "getInvoice", args: [id] });
    if (invoice.status === INVOICE.NONE) throw new Error("The network does not show this bill yet. Try again in a moment.");
    await send("POST", `${path}/invoices`, {
      ...details,
      onchainInvoiceId: low(id),
      referenceHash: low(invoice.referenceHash),
      whtBps: invoice.whtBps,
      ...(tx && { txHashCreated: low(tx) }),
      amountHandle: low(invoice.amount),
      whtHandle: low(invoice.wht),
      netHandle: low(invoice.net),
    });
  });
}

/** The owner's final check, before anything can be paid. The contracts do not know about it: the server keeps it. */
export const useConfirmRun = () => useChange<string>((send, path, id) => send("POST", `${path}/payroll-runs/${id}/confirm`));
export const useConfirmInvoice = () => useChange<string>((send, path, id) => send("POST", `${path}/invoices/${id}/confirm`));

/** Creates the business on the server. Its two vaults are issued next by the wallet through VeyroVaults. */
export function useCreateCompany() {
  const { send } = useSignIn();
  return useMutation({
    mutationFn: async (details: { name: string; username: string; countryCode: string }) =>
      (await send<{ organization: Company }>("POST", "/orgs", details)).organization,
  });
}

/**
 * Issues the business's own payroll vault and bills vault through VeyroVaults, then saves their
 * addresses on the business's record. Safe to call again: an existing pair is reused.
 */
export function useCreateVaults() {
  const { send } = useSignIn();
  const { address, chainId } = useConnection();
  const { mutateAsync: switchChain } = useSwitchChain();
  const client = usePublicClient({ chainId: CHAIN_ID });
  const write = useSend();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (orgId: string) => {
      if (!address || !client) throw new Error("Connect your wallet first.");
      const read = async () => {
        const [payrollVault, invoicePay] = await Promise.all([
          client.readContract({ address: VEYRO_VAULTS, abi: veyroVaultsAbi, functionName: "payrollVaultOf", args: [address] }),
          client.readContract({ address: VEYRO_VAULTS, abi: veyroVaultsAbi, functionName: "invoicePayOf", args: [address] }),
        ]);
        return { payrollVault, invoicePay, created: BigInt(payrollVault) !== 0n && BigInt(invoicePay) !== 0n };
      };
      let found = await read();
      if (!found.created) {
        if (chainId !== CHAIN_ID) await switchChain({ chainId: CHAIN_ID });
        const hash = await write({ address: VEYRO_VAULTS, abi: veyroVaultsAbi, chainId: CHAIN_ID, functionName: "createBusinessVaults" });
        const receipt = await client.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error("The network rejected this transaction. Nothing changed.");
        found = await read();
        if (!found.created) throw new Error("The network has not shown your new vaults yet. Try again in a moment.");
      }
      await send("PATCH", `/orgs/${orgId}`, { payrollVaultAddress: found.payrollVault, invoicePayAddress: found.invoicePay });
      await queries.invalidateQueries({ queryKey: ["company"] });
      return { payrollVault: found.payrollVault, invoicePay: found.invoicePay };
    },
  });
}

/** Links this wallet to the username an employer added, using their single-use invite. */
export function useClaim() {
  const { send } = useSignIn();
  return useMutation({
    mutationFn: ({ username, inviteToken }: { username: string; inviteToken: string }) =>
      send<{ employee: { id: string; orgId: string; username: string; walletAddress: string | null; claimStatus: string; status: string; claimedAt: string | null }; organization: { name: string } }>("POST", "/claims/employee", { username, inviteToken }),
  });
}

