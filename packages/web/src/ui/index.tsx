import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { Link } from "react-router";
import { addressUrl } from "../lib/chain";
import { formatAmount, shorten } from "../lib/payroll";

export function Title({ children }: { children: ReactNode }) {
  return <h1 className="text-[1.75rem] leading-tight wrap-anywhere sm:text-4xl">{children}</h1>;
}

export function Back({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="-ml-1.5 mb-1 inline-flex h-11 items-center gap-0.5 pr-3 font-medium text-brand underline-offset-4 hover:underline">
      <svg viewBox="0 0 24 24" className="size-5.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m14.5 6-6 6 6 6" /></svg>
      {children}
    </Link>
  );
}

/** A page: its heading, then one column. Pages that need two pass an aside, and both columns start level. */
export function Page({ head, aside, children }: { head: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  return (
    <main className={aside ? "" : "max-w-4xl"}>
      <header className="pt-3 pb-4 sm:pt-0 sm:pb-6">{head}</header>
      {aside ? <div className="grid gap-y-9 lg:grid-cols-[24rem_minmax(0,1fr)] lg:gap-x-24"><div className="min-w-0">{aside}</div><div className="min-w-0">{children}</div></div> : children}
    </main>
  );
}

/** Figures the way a pay document shows them: the parts, a rule, then the total. */
export function Statement({ rows, total, value }: { rows: { name: string; value: ReactNode }[]; total: string; value?: bigint }) {
  return (
    <dl>
      {rows.map((row) => <div key={row.name} className="flex min-h-10 items-center justify-between gap-5"><dt>{row.name}</dt><dd className="num text-right text-lg">{row.value}</dd></div>)}
      <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-5 border-t-2 border-ink pt-3">
        <dt className="font-semibold">{total}</dt>
        <dd className="ml-auto text-right"><span className="block font-display text-[2.25rem] leading-none font-semibold tracking-[-0.03em] sm:text-[2.5rem]"><Amount value={value} /></span><span className="mt-1.5 block text-sm text-muted">cUSDC</span></dd>
      </div>
    </dl>
  );
}

/** One line of a list: name on the left, value on the right. */
export function Line({ name, children }: { name: string; children: ReactNode }) {
  return <div className="flex min-h-13 items-center justify-between gap-5 border-t border-line py-2.5 first:border-0"><dt className="text-muted">{name}</dt><dd className="text-right font-medium">{children}</dd></div>;
}

export function Button({ kind = "primary", className = "", ...props }: ComponentProps<"button"> & { kind?: "primary" | "quiet" }) {
  const look = kind === "primary" ? "bg-brand text-white hover:bg-brand-dark" : "border border-field bg-white text-ink hover:bg-soft";
  return <button type="button" {...props} className={`inline-flex h-11 items-center justify-center rounded-xl px-4.5 text-sm font-semibold whitespace-nowrap transition-[background-color,scale] duration-150 active:scale-[0.97] disabled:opacity-55 ${look} ${className}`} />;
}

export function Lock() {
  return (
    <span className="lock" role="img" aria-label="Hidden amount">
      {Array.from({ length: 6 }, (_, i) => <i key={i} />)}
    </span>
  );
}

export function Amount({ value }: { value?: bigint }) {
  return value === undefined ? <Lock /> : <span className="num amount inline-block">{formatAmount(value)}</span>;
}

export function Wallet({ address }: { address: string }) {
  return <a className="whitespace-nowrap underline-offset-4 hover:underline" href={addressUrl(address)} target="_blank" rel="noreferrer" title={address}>{shorten(address)}</a>;
}

const Alert = () => <svg viewBox="0 0 16 16" className="mt-[0.1875rem] size-4 shrink-0 text-brand" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6.5" /><path d="M8 4.75V8.5M8 11.2v.05" /></svg>;

export function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" className="flex gap-2 text-sm font-medium text-ink"><Alert /><span className="min-w-0 wrap-anywhere">{children}</span></p>;
}

/** Says what is wrong with the field above it. */
export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return <p id={id} className="mt-1.5 flex gap-1.5 text-sm font-medium"><Alert />{children}</p>;
}

/** Every text field in the app. */
export const field = "h-12 w-full min-w-0 rounded-xl border border-field bg-white px-3 aria-invalid:border-2 aria-invalid:border-brand";

export function Countdown({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
  return <span className="tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>;
}
