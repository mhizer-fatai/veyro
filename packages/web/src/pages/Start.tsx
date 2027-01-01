import { KeyRound, Wallet as WalletIcon } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router";
import { useConnection } from "wagmi";
import { useAccount, useClaim, useCreateCompany, useCreateVaults, useSignIn, type Company, type Side } from "../lib/account";
import { codeOf } from "../lib/api";
import { countries } from "../lib/countries";
import { useLeaveWallet } from "../lib/gasless";
import { shorten } from "../lib/payroll";
import { PRIVY_LOGIN, SPONSORED_GAS, SPONSORSHIP_CONFIG_ERROR } from "../lib/privy";
import { explain } from "../lib/tx";
import { cleanUsername, inviteTokenFromHash, usernameProblem } from "../lib/username";
import { Button, buttonLook, Field, Handle, Problem } from "../ui";
import { linkLook } from "../ui/Access";
import { Choices } from "../ui/Choices";
import { useGo } from "../ui/motion";
import { useConnectWallet } from "../ui/Shell";

const isSide = (text: string | null): text is Side => text === "business" || text === "employee";

/** The way in: what you use Veyro for, your wallet, then the one thing each account needs. A wallet that has an account goes straight to it. */
export function Start() {
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const picked = params.get("as"), as = isSide(picked) ? picked : undefined;
  const { login } = useSignIn();
  const { status } = useConnection();
  const { side, has, jobs, isLoading, error, refetch, want } = useAccount();
  const claiming = cleanUsername(params.get("claim") ?? "");
  const inviteToken = inviteTokenFromHash(hash);
  const [claimed, setClaimed] = useState(false); // the page then says who they were linked to, before their account opens
  const newClaim = as === "employee" && !!claiming && !jobs.some((job) => job.username === claiming);
  const done = !!login && !isLoading && !claimed && !newClaim && (as ? has[as] : !!side);
  useEffect(() => { if (done && as) want(as); }, [done, as, want]);
  if (done) return <Navigate to="/app" replace />;

  return (
    <div className="start">
      <header><Link to="/" aria-label="Veyro website"><img src="/logo.svg" alt="Veyro" /></Link></header>
      <main>
        {login && error ? <Card title="Could not open your account"><Problem>{explain(error)}</Problem><Button kind="quiet" className="mt-5 h-12 w-full" onClick={refetch}>Try again</Button></Card>
          : status === "reconnecting" || (login && isLoading) ? <p role="status" className="text-center text-muted">Opening your account</p>
          : !as ? <Choose />
          : !login ? <Connect as={as} claiming={claiming} />
          : as === "business" ? <NewBusiness /> : <Claim first={claiming} firstInvite={inviteToken} onDone={() => setClaimed(true)} />}
      </main>
    </div>
  );
}

function Choose() {
  const { link } = useGo();
  const { login } = useSignIn();
  return (
    <>
      <h1>How will you use Veyro?</h1>
      <Choices onPick={(to, event) => link(to, "match")(event)} />
      {!login && <div className="start-more grid justify-items-center gap-1"><SignIn quiet mode="signin">I already have an account</SignIn>{PRIVY_LOGIN && <SignIn quiet mode="external">Use my existing browser wallet</SignIn>}</div>}
    </>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="start-card glass"><h1>{title}</h1>{children}</section>;
}

/**
 * Creates a passkey wallet (or signs in with one already on this device), then asks for the
 * sign-in signature by itself. Someone who closes the passkey prompt finds the button again.
 */
function SignIn({ children, quiet, mode = "signup" }: { children: string; quiet?: boolean; mode?: "signup" | "signin" | "external" }) {
  const { address } = useConnection();
  const wallet = useConnectWallet();
  const { signIn, isPending, error } = useSignIn();
  const [next, setNext] = useState(false);
  const kindMatches = !PRIVY_LOGIN || (mode === "external" ? wallet.kind === "external" : wallet.kind === "passkey");
  useEffect(() => {
    // Wait for the wallet kind that was asked for: signing in on the previously
    // connected wallet would open the wrong account.
    if (!next || !address || !kindMatches) return;
    setNext(false);
    signIn();
  }, [next, address, kindMatches, signIn]);
  if (mode === "external" && !wallet.hasExternal) return quiet ? null : <p className="font-medium">No browser wallet found. Continue with a passkey, or open this page in a browser with a crypto wallet, like MetaMask.</p>;
  if (!wallet.hasWallet) return quiet ? null : <p className="font-medium">Open this page in a browser with a crypto wallet, like MetaMask.</p>;
  const problem = wallet.error ?? error;
  const go = () => {
    if (address && kindMatches) return signIn();
    setNext(true);
    if (mode === "signin") wallet.signin(); else if (mode === "external") wallet.external(); else wallet.signup();
  };
  const waiting = mode === "external" || !PRIVY_LOGIN ? "Check your wallet" : mode === "signin" ? "Waiting for your passkey" : "Creating your passkey";
  const text = wallet.isPending ? waiting : isPending ? "Sign in your wallet" : quiet ? children : address ? "Sign in" : children;
  return (
    <>
      {quiet ? <button type="button" onClick={go} disabled={wallet.isPending || isPending} className={buttonLook("quiet")}><KeyRound aria-hidden="true" />{text}</button>
        : <Button className="h-12 w-full" onClick={go} disabled={wallet.isPending || isPending}>{address ? <KeyRound aria-hidden="true" /> : <WalletIcon aria-hidden="true" />}{text}</Button>}
      {problem && <div className="mt-4"><Problem>{explain(problem)}</Problem></div>}
    </>
  );
}

function Connect({ as, claiming }: { as: Side; claiming: string }) {
  return (
    <Card title="Connect your wallet">
      <p className="mt-2 mb-6 text-muted">{as === "business" ? "This wallet will own your business on Veyro." : claiming ? `This wallet gets the pay for @${claiming}.` : "This wallet gets your pay."} {SPONSORED_GAS ? "Your passkey creates the wallet — no app, no seed phrase. Veyro pays the network fee, so you need no test BNB." : PRIVY_LOGIN ? "Your passkey creates the wallet — no app, no seed phrase. One free signature signs you in." : "One free signature signs you in. It cannot move money."}</p>
      <SignIn>{PRIVY_LOGIN ? "Continue with a passkey" : "Connect wallet"}</SignIn>
      {PRIVY_LOGIN && <div className="mt-3 grid justify-items-center gap-1"><SignIn quiet mode="signin">I already have a passkey on this device</SignIn><SignIn quiet mode="external">Use my existing browser wallet</SignIn></div>}
      {PRIVY_LOGIN && <p className="mt-3 text-center text-sm text-muted">A browser wallet keeps its existing Veyro account and pays its own test BNB.</p>}
      {SPONSORSHIP_CONFIG_ERROR && <div className="mt-4"><Problem>{SPONSORSHIP_CONFIG_ERROR}</Problem></div>}
      <Change as={as} />
    </Card>
  );
}

/** Under each step: which wallet this is, and the way to the other kind of account. */
function Change({ as }: { as: Side }) {
  const { address } = useConnection();
  const leave = useLeaveWallet();
  const { signOut } = useSignIn();
  const { side } = useAccount();
  const { link } = useGo();
  const other = as === "business" ? "employee" : "business", to = side ? "/app" : `/app/start?as=${other}`;
  return (
    <div className="mt-4 flex flex-wrap justify-between gap-x-6 border-t border-ink/10 pt-2 text-sm">
      <Link to={to} onClick={link(to, "match")} className={`inline-flex h-11 items-center ${linkLook}`}>{side ? "Back to your account" : other === "business" ? "I run a business" : "I am an employee"}</Link>
      {address && <button type="button" className="h-11 text-muted hover:text-ink" onClick={() => { signOut(); leave(); }}>{shorten(address)}, change</button>}
    </div>
  );
}

function NewBusiness() {
  const create = useCreateCompany();
  const vaults = useCreateVaults();
  const { send } = useSignIn();
  const queries = useQueryClient();
  const { want } = useAccount();
  const [draft, setDraft] = useState({ name: "", username: "", countryCode: "" });
  const [tried, setTried] = useState(false);
  const [taken, setTaken] = useState("");
  const username = cleanUsername(draft.username);
  const problems = { name: draft.name.trim() ? null : "Enter your business name", username: usernameProblem(draft.username) ?? (taken === username ? `@${taken} is taken. Try another one.` : null), country: draft.countryCode ? null : "Choose a country" };
  const show = (key: keyof typeof problems) => (tried ? problems[key] : null);
  const busy = create.isPending || vaults.isPending;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    try {
      let organization: Company;
      try {
        organization = await create.mutateAsync({ name: draft.name.trim(), username, countryCode: draft.countryCode });
      } catch (error) {
        if (codeOf(error) === "username_taken") { setTaken(username); return; }
        // The server may have created the business even though its reply did not arrive (a slow
        // network, or a database waking up). Look for it before asking the person to try again.
        const mine = await send<{ organizations: Company[] }>("GET", "/orgs").catch(() => null);
        const found = mine?.organizations.find((one) => one.username === username);
        if (!found) throw error;
        create.reset();
        organization = found;
      }
      // The business exists on the server; one wallet confirmation then creates its own vaults.
      // If the wallet declines, the business still opens and its dashboard offers to create them.
      await vaults.mutateAsync(organization.id).catch(() => null);
    } catch (error) {
      if (codeOf(error) === "username_taken") setTaken(username);
    } finally {
      want("business");
      await queries.invalidateQueries({ queryKey: ["company"] });
    }
  };
  const problem = create.error && codeOf(create.error) !== "username_taken" ? explain(create.error) : null;
  return (
    <Card title="Create your business">
      <form onSubmit={submit} noValidate className="mt-5 grid gap-4">
        <Field id="name" label="Business name" problem={show("name")}>{(props) => <input {...props} value={draft.name} maxLength={120} autoComplete="organization" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
        <Field id="username" label="Business username" problem={show("username")} hint="Other businesses use this to pay you.">{(props) => <Handle {...props} value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} />}</Field>
        <Field id="country" label="Country" problem={show("country")}>{(props) => <Country {...props} value={draft.countryCode} onChange={(countryCode) => setDraft({ ...draft, countryCode })} />}</Field>
        {problem && <Problem>{problem}</Problem>}
        <Button type="submit" className="mt-1 h-12" disabled={busy}>{create.isPending ? "Creating" : vaults.isPending ? "Confirm in your wallet" : "Create business"}</Button>
        {vaults.isPending && <p className="text-sm text-muted" role="status">One confirmation creates your payroll vault and your bills vault.</p>}
      </form>
      <Change as="business" />
    </Card>
  );
}

export function Country({ value, onChange, ...props }: { id: string; className: string; value: string; onChange: (code: string) => void }) {
  return <select {...props} value={value} onChange={(e) => onChange(e.target.value)}><option value="" disabled>Choose a country</option>{countries.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}</select>;
}

/** What went wrong with a claim, and what to do about it. */
function claimProblem(error: Error, name: string) {
  switch (codeOf(error)) {
    case "claim_not_found": case "not_found": return `No invitation found for @${name}. Check the spelling, or ask your employer to add @${name} in Veyro.`;
    case "claim_wrong_type": return `@${name} belongs to a business, not to an employee. To run a business yourself, choose "I run a business" below.`;
    case "claim_already_claimed": return `Someone already claimed @${name}. If that was you, sign in with the wallet you used. If it was not, ask your employer to release the username.`;
    case "claim_invite_invalid": return `This invite link for @${name} is invalid or has expired. Ask your employer to send a new invite link.`;
    default: return explain(error);
  }
}

function Claim({ first, firstInvite, onDone }: { first: string; firstInvite: string; onDone: () => void }) {
  const claim = useClaim();
  const queries = useQueryClient();
  const { want } = useAccount();
  const { go } = useGo();
  const [name, setName] = useState(first);
  const [invite, setInvite] = useState(firstInvite);
  const [problem, setProblem] = useState<string | null>(null);
  const [asked, setAsked] = useState("");
  const [opening, setOpening] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const wrong = usernameProblem(name) ?? (invite.trim() ? null : "Open the private invite link your employer sent, or paste its invite code");
    const clean = cleanUsername(name);
    setProblem(wrong);
    if (wrong) return;
    setAsked(clean);
    claim.mutate({ username: clean, inviteToken: invite.trim() }, { onSuccess: onDone });
  };
  const open = async () => {
    setOpening(true);
    await queries.invalidateQueries({ queryKey: ["company"] });
    want("employee");
    go("/app", "match");
  };
  if (claim.data) return (
    <Card title={`You're in, @${claim.data.employee.username}`}>
      <p className="mt-2 mb-6 text-muted">{claim.data.organization.name} pays you as an employee. Your payslips arrive in this wallet, and only you and your employer can read them.</p>
      <Button className="h-12 w-full" onClick={open} disabled={opening}>{opening ? "Opening" : "Open my payslips"}</Button>
    </Card>
  );
  return (
    <Card title="Claim your username">
      <p className="mt-2 text-muted">Your employer added a username for you. Open their private invite link to link this wallet. The username alone is not enough.</p>
      <form onSubmit={submit} noValidate className="mt-5 grid gap-4">
        <Field id="claim" label="Employee username" problem={problem ?? (claim.error && claimProblem(claim.error, asked))}>{(props) => <Handle {...props} value={name} onChange={(e) => { setName(e.target.value); setProblem(null); claim.reset(); }} />}</Field>
        <Field id="invite" label="Invite code" hint="Filled in by your employer's private invite link.">{(props) => <input {...props} value={invite} autoComplete="off" spellCheck={false} onChange={(e) => { setInvite(e.target.value); setProblem(null); claim.reset(); }} />}</Field>
        <Button type="submit" className="h-12" disabled={claim.isPending}>{claim.isPending ? "Checking" : "Claim username"}</Button>
      </form>
      <Change as="employee" />
    </Card>
  );
}
