import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Link } from "react-router";
import { addressUrl } from "../lib/links";
import { formatAmount, shorten, type Tone } from "../lib/payroll";
import { useMorph } from "./morph";
import { calm, useGo } from "./motion";

/** A screen's heading. The part name lets it travel from the list to the page it opens. */
export function Title({ part, children }: { part?: string; children: ReactNode }) {
  return <h1 data-part={part} className="w-fit max-w-full text-[1.75rem] leading-tight wrap-anywhere sm:text-[2rem]">{children}</h1>;
}

/** The way back from a page the navigation does not list. */
export function Back({ to, children }: { to: string; children: ReactNode }) {
  const { link } = useGo();
  return (
    <Link to={to} onClick={link(to, "match")} className="-ml-1.5 inline-flex h-11 items-center gap-0.5 pr-3 font-medium text-brand underline-offset-4 hover:underline xl:mb-1">
      <svg viewBox="0 0 24 24" className="size-5.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m14.5 6-6 6 6 6" /></svg>
      {children}
    </Link>
  );
}

/** A page: its heading, then its content. Pages that need two columns pass an aside, and both start level. */
export function Page({ head, aside, children }: { head: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  return (
    <main>
      <header className="pt-2 pb-5 sm:pt-5 sm:pb-7 xl:pt-7">{head}</header>
      {aside ? <div className="grid items-start gap-5 lg:grid-cols-[20.5rem_minmax(0,1fr)] lg:gap-6"><div className="min-w-0">{aside}</div><div className="min-w-0">{children}</div></div> : children}
    </main>
  );
}

/** One line under a total. With an `ink` it is also a part of the bar, as long as its amount or its `size`. */
export type Part = { name: string; amount?: bigint; text?: ReactNode; less?: boolean; ink?: string; size?: bigint; alert?: boolean };

const plain = "var(--color-field)";
const inked = (ink: string) => ({ "--ink": ink }) as CSSProperties;

/** The camera pulls back from the rock the first time a card shows. After that the picture is just there. */
let arrived = false;

/**
 * The one card on a screen with its main figure, on a photo in Veyro's orange. Under the figure, a bar in the strokes of
 * the logo shows what it is made of. While amounts are locked the bar is one plain color, so its shape tells nothing.
 * `ink` makes the figure itself the first part of the bar. News, like a sent payment, takes the card over for a moment.
 */
export function Total({ name, value, ink, parts = [], action, news, children }: { name: string; value?: bigint; ink?: string; parts?: Part[]; action?: ReactNode; news?: string; children?: ReactNode }) {
  const [arrive] = useState(() => !arrived && !calm() && !document.documentElement.dataset.move);
  useEffect(() => { arrived = true; }, []);
  const bar = [...(ink ? [{ name, ink, size: value }] : []), ...parts.flatMap((part) => (part.ink ? [{ name: part.name, ink: part.ink, size: "size" in part ? part.size : part.amount }] : []))];
  const known = bar.every((one) => one.size !== undefined) && bar.some((one) => one.size);
  const mark = (color?: string) => color && <i className="swatch" style={inked(known ? color : plain)} aria-hidden="true" />;
  return (
    <section className="hero" data-part="block" data-news={news ? "" : undefined}>
      <img src="/photo/sand.webp" alt="" className="hero-photo" data-arrive={arrive ? "" : undefined} />
      {news && <p className="hero-news" role="status">{news}</p>}
      <div className="hero-body glass">
        <h2>{mark(ink)}{children ? name : `${name}, cUSDC`}</h2>
        {children ?? <p data-part="net" className="hero-figure w-fit" style={{ "--length": value === undefined ? 0 : formatAmount(value).length } as CSSProperties}><Amount value={value} /></p>}
        {bar.length > 0 && <div className="ticks" aria-hidden="true">{known ? bar.map((one) => (one.size ? <i key={one.name} style={{ "--part": Number(one.size), ...inked(one.ink) } as CSSProperties} /> : null)) : <i style={{ "--part": 1, ...inked(plain) } as CSSProperties} />}</div>}
        <div className="hero-foot">
          <dl className="hero-parts">{parts.map((part) => <div key={part.name} className={part.alert ? "text-red" : undefined}><dt>{part.alert ? <i className="swatch" style={inked("currentColor")} aria-hidden="true" /> : mark(part.ink)}{part.name}</dt><dd className="num">{part.text ?? <>{part.less && !!part.amount && "− "}<Amount value={part.amount} /></>}</dd></div>)}</dl>
          {action}
        </div>
      </div>
    </section>
  );
}

/** One of the accounts a screen turns on. The picked one has the gold line, and what follows belongs to it. */
export function AccountCard({ icon: Icon, name, chip, note, picked, children, ...props }: { icon: LucideIcon; name: string; chip?: ReactNode; note: string; picked: boolean } & ComponentProps<"button">) {
  return (
    <button {...props} type="button" className="account" aria-pressed={picked}>
      <span className="account-top"><Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />{name}{chip}</span>
      {children && <span className="account-left">{children}</span>}
      <span className="text-sm text-muted">{note}</span>
    </button>
  );
}

/** What a screen shows before there is anything in it: a landscape under the words. */
export function Blank({ action, children }: { action?: ReactNode; children: ReactNode }) {
  return <section className="blank">{children}{action && <div className="mt-5">{action}</div>}</section>;
}

/** One step of a payroll: ticked, or still open. */
export const Step = ({ done }: { done: boolean }) => (
  <svg viewBox="0 0 16 16" data-done={done ? "" : undefined} className="step size-4 shrink-0" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {done ? <><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="m5.2 8.2 2 2 3.6-4" stroke="var(--step-tick, #fff)" /></> : <circle cx="8" cy="8" r="6.1" stroke="currentColor" />}
  </svg>
);

/** Where something stands. The color says the same as the word: see the tones in index.css. */
export const Chip = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className="chip" data-tone={tone}>{children}</span>;

/** A tray: it names what lies in it, and holds it on white. A `bare` tray holds cards of its own. */
export function Group({ title, action, bare, children, className = "", ...props }: { title?: ReactNode; action?: ReactNode; bare?: boolean } & Omit<ComponentProps<"section">, "title">) {
  return <section {...props} className={`group-box ${className}`}>{title && <div className="group-head"><h2>{title}</h2>{action}</div>}{bare ? children : <div className="group-panel">{children}</div>}</section>;
}

/** A tray for words and forms, with room around them. */
export function Box({ children, ...props }: ComponentProps<typeof Group>) {
  return <Group {...props}><div className="py-5">{children}</div></Group>;
}

/** For what cannot be undone. */
export const dangerLook = "inline-flex h-11 items-center gap-1.5 text-sm font-medium text-red underline-offset-4 hover:underline disabled:opacity-55 [&_svg]:size-4.5";

/** One line of a list: name on the left, value on the right. */
export function Line({ icon: Icon, name, children }: { icon: LucideIcon; name: string; children: ReactNode }) {
  return <div className="flex min-h-15 items-center justify-between gap-5 border-t border-line py-2.5 first:border-0"><dt className="flex items-center gap-3 text-muted"><Icon className="size-5 shrink-0 text-ink" aria-hidden="true" />{name}</dt><dd className="text-right font-medium">{children}</dd></div>;
}

const buttons = { primary: "bg-brand text-white shadow-key hover:bg-brand-dark", quiet: "bg-white text-ink shadow-quiet hover:bg-soft", light: "bg-white text-ink hover:bg-tint" };
export const buttonLook = (kind: keyof typeof buttons = "primary") => `inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4.5 text-[0.9375rem] font-medium whitespace-nowrap transition-[background-color,scale] duration-150 active:scale-[0.97] disabled:opacity-55 [&_svg]:size-4.5 [&_svg]:shrink-0 ${buttons[kind]}`;

export function Button({ kind = "primary", className = "", ...props }: ComponentProps<"button"> & { kind?: keyof typeof buttons }) {
  return <button type="button" {...props} className={`${buttonLook(kind)} ${className}`} />;
}

const inks = [["#c2470a", "#ffd9c2"], ["#1c5796", "#c3defa"], ["#1f6a3c", "#c4ebcf"], ["#17130f", "#ff8a4c"], ["#f3c964", "#5e3d02"], ["#ffd9c2", "#a33a06"], ["#5a3216", "#f6cfa6"]] as const;

/** Four logo strokes whose heights and colors come from the address, so the same wallet always looks the same. */
export function WalletMark({ address, className = "size-10" }: { address: string; className?: string }) {
  let hash = 7;
  for (const char of address.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d) >>> 0;
  hash = (hash ^ (hash >>> 13)) >>> 0;
  const [back, front] = inks[hash % inks.length]!;
  return (
    <svg viewBox="0 0 40 40" className={`shrink-0 rounded-full ${className}`} aria-hidden="true">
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

/** An amount, or six strokes while it is locked. Unlocking turns the strokes into the figures. */
export function Amount({ value }: { value?: bigint }) {
  const box = useRef<HTMLSpanElement>(null);
  const text = value === undefined ? undefined : formatAmount(value);
  useMorph(box, text);
  return <span ref={box} className="amount num">{text === undefined ? <Lock /> : <span>{text}</span>}</span>;
}

export function Wallet({ address }: { address: string }) {
  return <a className="whitespace-nowrap underline-offset-4 hover:underline" href={addressUrl(address)} target="_blank" rel="noreferrer" title={address}>{shorten(address)}</a>;
}

export const Alert = () => <svg viewBox="0 0 16 16" className="alert size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6.5" /><path d="M8 4.75V8.5M8 11.2v.05" /></svg>;

/** The arrow of a row that opens. */
export const More = () => <svg viewBox="0 0 16 16" className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>;

export function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" className="flex gap-2 text-sm font-medium text-ink [&>.alert]:mt-0.5"><Alert /><span className="min-w-0 wrap-anywhere">{children}</span></p>;
}

/** Says what is wrong with the field above it. */
export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return <p id={id} className="mt-1.5 flex gap-1.5 text-sm font-medium [&>.alert]:mt-0.5"><Alert />{children}</p>;
}

/** Every text field in the app. */
export const field = "h-12 w-full min-w-0 rounded-xl border border-field bg-white px-3 aria-invalid:border-2 aria-invalid:border-red";

/** A labelled field with a hint or its problem under it. */
export function Field({ id, label, problem, hint, children, className = "" }: { id: string; label: string; problem?: ReactNode; hint?: string; children: (props: { id: string; className: string; "aria-invalid": boolean; "aria-describedby"?: string }) => ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {children({ id, className: `${field} mt-1`, "aria-invalid": !!problem, "aria-describedby": problem ? `${id}-error` : hint ? `${id}-hint` : undefined })}
      {problem ? <FieldError id={`${id}-error`}>{problem}</FieldError> : hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">{hint}</p>}
    </div>
  );
}

/** A username field. The @ stands in front of it, so nobody has to type it. */
export function Handle({ className, ...props }: ComponentProps<"input">) {
  return <span className="handle"><span aria-hidden="true">@</span><input {...props} className={className} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} maxLength={31} /></span>;
}

export function Countdown({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000));
  return <span className="tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>;
}
