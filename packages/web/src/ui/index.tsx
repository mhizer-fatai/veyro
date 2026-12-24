import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { addressUrl } from "../lib/chain";
import { formatAmount, shorten } from "../lib/payroll";

export function Button({ kind = "primary", className = "", ...props }: ComponentProps<"button"> & { kind?: "primary" | "quiet" }) {
  const look = kind === "primary" ? "bg-brand text-white hover:bg-brand-dark" : "border border-line bg-white text-ink hover:bg-warm";
  return <button type="button" {...props} className={`inline-flex h-11 items-center justify-center rounded-lg px-4.5 text-sm font-semibold whitespace-nowrap transition-colors disabled:opacity-55 ${look} ${className}`} />;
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
  return <a className="num underline-offset-4 hover:underline" href={addressUrl(address)} target="_blank" rel="noreferrer" title={address}>{shorten(address)}</a>;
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
