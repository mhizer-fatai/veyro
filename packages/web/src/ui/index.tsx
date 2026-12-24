import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { addressUrl } from "../lib/chain";
import { formatAmount, shorten } from "../lib/payroll";

/** The app's only card: a white sheet. One per screen, never nested. */
export function Sheet({ className = "", ...props }: ComponentProps<"section">) {
  return <section {...props} className={`rounded-3xl border border-line bg-white px-5 sm:px-7 ${className}`} />;
}

export function Title({ children }: { children: ReactNode }) {
  return <h1 className="text-[2rem] leading-tight wrap-anywhere sm:text-4xl">{children}</h1>;
}

/** One line of a sheet: name on the left, value on the right. */
export function Line({ name, children }: { name: string; children: ReactNode }) {
  return <div className="flex min-h-12 items-center justify-between gap-5 border-t border-line py-2.5"><dt className="text-muted">{name}</dt><dd className="text-right font-medium">{children}</dd></div>;
}

export function Button({ kind = "primary", className = "", ...props }: ComponentProps<"button"> & { kind?: "primary" | "quiet" }) {
  const look = kind === "primary" ? "bg-brand text-white hover:bg-brand-dark" : "border border-line bg-white text-ink hover:bg-warm";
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

export function Status({ children }: { children: ReactNode }) {
  return <span><span className="mr-2 inline-block size-1.5 rounded-full bg-brand align-middle" />{children}</span>;
}

export function Wallet({ address }: { address: string }) {
  return <a className="num whitespace-nowrap underline-offset-4 hover:underline" href={addressUrl(address)} target="_blank" rel="noreferrer" title={address}>{shorten(address)}</a>;
}

export function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" className="border-l-2 border-brand pl-3 text-sm wrap-anywhere">{children}</p>;
}

export function Countdown({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
  return <span className="num">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>;
}
