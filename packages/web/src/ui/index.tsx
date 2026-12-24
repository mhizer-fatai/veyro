import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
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

/** A page: its heading, then its content. Pages that need two columns pass an aside, and both start level. */
export function Page({ head, aside, children }: { head: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  return (
    <main>
      <header className="pt-3 pb-5 sm:pt-0 sm:pb-7">{head}</header>
      {aside ? <div className="grid items-start gap-5 lg:grid-cols-[25rem_minmax(0,1fr)] lg:gap-6"><div className="min-w-0">{aside}</div><div className="min-w-0">{children}</div></div> : children}
    </main>
  );
}

/** A filled block that holds one group of related things. */
export function Box({ className = "", ...props }: ComponentProps<"section">) {
  return <section {...props} className={`rounded-3xl bg-soft px-5 sm:px-6 ${className}`} />;
}

/** The orange block with a screen's main figure. The parts that make up the figure sit under it. */
export function Hero({ icon: Icon, name, children, parts = [], className = "" }: { icon: LucideIcon; name: string; children: ReactNode; parts?: { name: string; value: ReactNode }[]; className?: string }) {
  return (
    <div className={`hero ${className}`}>
      <img src="/mark.webp" alt="" width="640" height="640" className="hero-art" />
      <div className="px-5 pt-5 pb-5 sm:px-6 sm:pt-6">
        <p className="flex max-w-40 items-center gap-2 font-semibold"><Icon className="size-5 shrink-0" aria-hidden="true" />{name}</p>
        <div className="mt-22">{children}</div>
      </div>
      {parts.length > 0 && <dl className="grid grid-cols-2 border-t border-white/30">{parts.map((part) => <div key={part.name} className="min-w-0 px-5 py-4 not-first:border-l not-first:border-white/30 sm:px-6"><dt className="text-sm">{part.name}</dt><dd className="num mt-0.5 text-lg font-semibold">{part.value}</dd></div>)}</dl>}
    </div>
  );
}

/** The total first, then the two parts it comes from. */
export function Statement({ icon, rows, total, value }: { icon: LucideIcon; rows: { name: string; value: ReactNode }[]; total: string; value?: bigint }) {
  return (
    <Hero icon={icon} name={total} parts={rows}>
      <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1"><span className="font-display text-[2.75rem] leading-none font-semibold tracking-[-0.04em]"><Amount value={value} /></span><span className="font-medium">cUSDC</span></p>
    </Hero>
  );
}

/** What a screen shows before there is anything in it. */
export function Blank({ children }: { children: ReactNode }) {
  return (
    <Box className="grid items-center gap-2 overflow-hidden pt-7 sm:grid-cols-[minmax(0,1fr)_17rem] sm:gap-8 sm:py-8 sm:pl-8">
      <div className="min-w-0">{children}</div>
      <img src="/payslip.webp" alt="" width="640" height="711" className="-mb-10 w-60 justify-self-center sm:my-0 sm:w-full" />
    </Box>
  );
}

/** One line of a list: name on the left, value on the right. */
export function Line({ icon: Icon, name, children }: { icon: LucideIcon; name: string; children: ReactNode }) {
  return <div className="flex min-h-15 items-center justify-between gap-5 border-t border-line py-2.5 first:border-0"><dt className="flex items-center gap-3 text-muted"><Icon className="size-5 shrink-0 text-ink" aria-hidden="true" />{name}</dt><dd className="text-right font-medium">{children}</dd></div>;
}

const buttons = { primary: "bg-ink text-white hover:bg-[#3a342e]", quiet: "border border-field bg-white text-ink hover:bg-soft", light: "bg-white text-ink hover:bg-[#fbe9df]" };
export const buttonLook = (kind: keyof typeof buttons = "primary") => `inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4.5 text-sm font-semibold whitespace-nowrap transition-[background-color,scale] duration-150 active:scale-[0.97] disabled:opacity-55 [&_svg]:size-4.5 [&_svg]:shrink-0 ${buttons[kind]}`;

export function Button({ kind = "primary", className = "", ...props }: ComponentProps<"button"> & { kind?: keyof typeof buttons }) {
  return <button type="button" {...props} className={`${buttonLook(kind)} ${className}`} />;
}

const inks = [["#c2470a", "#ffd9c2"], ["#17130f", "#ff8a4c"], ["#ffd9c2", "#a33a06"], ["#7a2c05", "#ffb38a"], ["#e4e0dc", "#17130f"]] as const;

/** Four logo strokes whose heights and colors come from the address, so the same wallet always looks the same. */
export function WalletMark({ address, className = "size-10" }: { address: string; className?: string }) {
  let hash = 7;
  for (const char of address.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d) >>> 0;
  hash = (hash ^ (hash >>> 13)) >>> 0;
  const [back, front] = inks[hash % inks.length]!;
  return (
    <svg viewBox="0 0 40 40" className={`shrink-0 rounded-xl ${className}`} aria-hidden="true">
      <rect width="40" height="40" fill={back} />
      {[0, 1, 2, 3].map((i) => { const h = 8 + ((hash >>> (i * 5 + 3)) % 5) * 4; const x = 7.5 + i * 6.6, y = 20 - h / 2; return <path key={i} d={`M${x + h * 0.22} ${y}h4.6l${-h * 0.44} ${h}h-4.6z`} fill={front} />; })}
    </svg>
  );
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
