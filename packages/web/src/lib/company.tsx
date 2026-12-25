import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Address, Hex, PublicClient } from "viem";
import { useConnection, usePublicClient, useSignMessage } from "wagmi";
import { payrollVaultAbi } from "../generated/abi";
import { server, ServerError, type Send } from "./api";
import { CHAIN_ID, VAULT } from "./chain";
import type { LogEntry } from "./dashboard";
import { RUN, type RunState } from "./payroll";
import { missingPosts, type RunRecord } from "./records";
import { useCompanyRole, useRunTxs } from "./runs";

export type Role = "OWNER" | "APPROVER" | "OPS_ADMIN" | "WORKER" | "VENDOR" | "AUDITOR";
export type Member = { userId: string; walletAddress: string; role: Role; status: "ACTIVE" | "INVITED" | "REVOKED" };
export type Employee = { id: string; walletAddress: string; fullName: string; taxBps: number; status: string };
type Organization = { id: string; name: string; role: Role; createdBy: string | null };
export type Company = { id: string; name: string; role: Role };

/** Roles that run payroll. Everyone else reads their own payslip and needs no company screen. */
const runsPayroll = (role: Role) => role === "OWNER" || role === "APPROVER" || role === "OPS_ADMIN";
export const roleNames: Partial<Record<Role, string>> = { OWNER: "Owner", APPROVER: "Approver", OPS_ADMIN: "Payroll maker" };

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
export const useTeam = () => useCompanyData("team", async (send, path) => (await send<{ members: Member[] }>("GET", `${path}/members`)).members.filter((m) => m.status === "ACTIVE" && runsPayroll(m.role)));
/** `watch` looks again every 15 seconds, for a page that waits for somebody else. */
export const useRecords = (watch = false) => useCompanyData("runs", async (send, path) => new Map((await readAll<RunRecord>(send, `${path}/payroll-runs`)).map((run) => [run.onchainRunId, run])), watch);

/** The newest entries of the company's log. It never holds an amount. */
export const useLog = () => useCompanyData("log", async (send, path) => (await send<{ items: LogEntry[] }>("GET", `${path}/audit-log?limit=60`)).items, true);

/** The name behind a wallet, for the company only. Everyone else sees the address. */
export function useNames() {
  const { data } = usePeople();
  return (wallet: string) => data?.find((person) => person.walletAddress === wallet.toLowerCase())?.fullName;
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

/** The company's record of one run. While the chain is ahead of it, this catches the record up. */
export function useRecord(id: Hex, run?: RunState) {
  const { login, send } = useSignIn();
  const { company } = useCompany();
  const queries = useQueryClient();
  const [watch, setWatch] = useState(false);
  const records = useRecords(watch);
  const record = records.data?.get(low(id));
  useEffect(() => setWatch(record?.status === "AWAITING_APPROVAL"), [record?.status]);
  const txs = useRunTxs(id);
  const posts = run && record ? missingPosts(run, record, txs) : [];
  const lost = posts === null; // the chain moved, but the network does not show the transaction yet
  useEffect(() => {
    if (!lost) return;
    const timer = setInterval(() => void queries.invalidateQueries({ queryKey: ["activity"] }), 5000);
    return () => clearInterval(timer);
  }, [lost, queries]);
  const catchUp = useQuery({
    queryKey: ["company", company?.id, "catch-up", id, posts?.map((post) => post.path)],
    enabled: !!company && !!record && !!posts?.length,
    retry: 2,
    staleTime: Infinity,
    queryFn: async () => {
      for (const { path, body } of posts!) await send("POST", `/orgs/${company!.id}/payroll-runs/${record!.id}/${path}`, body);
      await queries.invalidateQueries({ queryKey: ["company", company!.id, "runs"] });
      return true;
    },
  });
  return {
    record,
    isMine: !!record && record.createdBy === login?.userId,
    isLoading: !!company && records.isPending,
    error: records.error ?? catchUp.error,
    refetch: () => void (records.error ? records.refetch() : catchUp.refetch()),
  };
}

export const useDecide = () =>
  useChange<{ record: RunRecord; decision: "APPROVE" | "REJECT" }>(async (send, path, { record, decision }) => {
    const { items } = await send<{ items: { id: string }[] }>("GET", `${path}/approvals?status=PENDING&entityType=PAYROLL_RUN&entityId=${record.id}`);
    if (!items[0]) throw new Error("Someone has already answered this.");
    await send("POST", `${path}/approvals/${items[0].id}/decision`, { decision });
  });
export const useAskApproval = () => useChange<RunRecord>((send, path, record) => send("POST", `${path}/payroll-runs/${record.id}/submit`));

/** Names the company. Its contract address goes with it, so the server's indexer can match the two. */
export function useCreateCompany() {
  const { send } = useSignIn();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const { organization } = await send<{ organization: Organization }>("POST", "/orgs", { name });
      await send("PATCH", `/orgs/${organization.id}`, { payrollVaultAddress: VAULT });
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
