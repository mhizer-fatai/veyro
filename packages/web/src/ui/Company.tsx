import { KeyRound } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useConnection } from "wagmi";
import { useCompany, useCreateCompany, useSignIn, type Company } from "../lib/company";
import { useCompanyRole } from "../lib/runs";
import { explain } from "../lib/tx";
import type { ArtName } from "./art";
import { Blank, Box, Button, field, FieldError, Page, Problem } from "./index";
import { ConnectPrompt } from "./Shell";

/** A screen that only the people who run a company's payroll can open. It asks for what is still missing: a wallet, a sign-in, a company. `frame` is the page heading while it asks. */
export function WithCompany({ art, frame, children }: { art: ArtName; frame: ReactNode; children: (company: Company) => ReactNode }) {
  const { address } = useConnection();
  const { login, signIn, isPending, error } = useSignIn();
  const role = useCompanyRole(address);
  const { company, isLoading, error: failed, refetch } = useCompany();

  const show = (body: ReactNode) => <Page head={frame}>{body}</Page>;
  if (!address) return show(<ConnectPrompt art={art}>Connect the wallet you run payroll with.</ConnectPrompt>);
  if (!login) return show(
    <Blank art={art} action={<Button onClick={signIn} disabled={isPending}><KeyRound aria-hidden="true" />{isPending ? "Sign in your wallet" : "Sign in"}</Button>}>
      <p className="max-w-sm font-display text-xl leading-snug font-semibold tracking-tight lg:max-w-md lg:text-3xl lg:leading-tight">Sign in to open your company.</p>
      <p className="mt-2.5 max-w-xs text-muted">One free signature. It cannot move money or read an amount.</p>
      {error && <div className="mt-3"><Problem>{explain(error)}</Problem></div>}
    </Blank>
  );
  if (failed) return show(<div className="grid justify-items-start gap-4"><Problem>{explain(failed)}</Problem><Button kind="quiet" onClick={() => refetch()}>Try again</Button></div>);
  if (isLoading || role.isLoading) return show(<p className="text-muted" role="status">Opening your company</p>);
  if (company) return children(company);
  if (role.isOwner) return show(<NameCompany />);
  return show(<p className="max-w-lg text-muted">This wallet is not on the company's team. Ask the owner to add it, or switch to the wallet they added.</p>);
}

function NameCompany() {
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const create = useCreateCompany();
  const missing = tried && !name.trim();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (name.trim()) create.mutate(name.trim());
  };
  return (
    <form onSubmit={submit} noValidate>
      <Box className="max-w-xl py-6">
        <h2 className="text-xl">Name your company</h2>
        <p className="mt-1.5 text-muted">Then you can keep a list of the people you pay, and give your team roles.</p>
        <label htmlFor="company" className="mt-6 block text-sm font-medium">Company name</label>
        <input id="company" className={`${field} mt-1.5`} value={name} maxLength={80} autoComplete="organization" aria-invalid={missing} aria-describedby={missing ? "company-error" : undefined} onChange={(e) => setName(e.target.value)} />
        {missing && <FieldError id="company-error">Enter your company's name</FieldError>}
        <Button type="submit" className="mt-5" disabled={create.isPending}>{create.isPending ? "Saving" : "Save company"}</Button>
        {create.error && <div className="mt-4"><Problem>{explain(create.error)}</Problem></div>}
      </Box>
    </form>
  );
}
