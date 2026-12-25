import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { hasServer } from "../lib/api";
import { addressUrl, COMPLIANCE, CUSDC, USDC, VAULT } from "../lib/links";
import { loadApp } from "../lib/load";
import { parseAmount, parseRate, shorten, taxOf } from "../lib/payroll";
import { Amount, Box, buttonLook, field, FieldError, More, Statement } from "../ui";
import { Art, type ArtName } from "../ui/art";
import { calm, useGo } from "../ui/motion";

const sections = [["try", "Try it"], ["how", "How it works"], ["questions", "Questions"]] as const;

/** The public page. Every claim on it is something the contract or the app does today. */
export function Landing() {
  const { go } = useGo();
  const [leaving, setLeaving] = useState(false);
  const top = useRef<HTMLElement>(null);
  const end = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState({ top: true, end: false });
  const past = !seen.top && !seen.end; // the bar leaves the first screen and the last one alone: they have the button already

  useEffect(() => {
    const watch = new IntersectionObserver((entries) => entries.forEach((e) => setSeen((now) => ({ ...now, [e.target === top.current ? "top" : "end"]: e.isIntersecting }))), { rootMargin: "-30% 0px" });
    watch.observe(top.current!);
    watch.observe(end.current!);
    return () => watch.disconnect();
  }, []);

  /** From the first screen the camera rushes into the picture, and the app opens out of the orange. */
  const enter = async (e: MouseEvent) => {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const rush = seen.top && !calm();
    if (rush) setLeaving(true);
    try {
      await Promise.all([loadApp(), rush && new Promise((done) => setTimeout(done, 470))]);
      go("/app", "match");
    } catch {
      location.assign("/app"); // the download failed: let the browser try
    }
  };
  const open = (kind: "primary" | "light", className = "") => <a href="/app" onClick={enter} onPointerEnter={() => void loadApp().catch(() => {})} className={`${buttonLook(kind)} ${className}`}>Open the app</a>;

  return (
    <div className="landing" data-leaving={leaving ? "" : undefined}>
      <a href="#try" className="skip">Skip to content</a>
      <Opening place={top} leaving={leaving}>{open("light", "h-12 px-6 text-base!")}</Opening>
      <main>
        <div className="status-bar" aria-hidden="true" />
        <TryIt />
        <How />
        <Contracts />
        <Questions />
        <section ref={end} className="ending">
          <h2>Run your first payroll<br />on testnet</h2>
          <p className="mt-4 max-w-md text-lg text-muted">You need a browser wallet. The test money is free and has no value.</p>
          {open("primary", "mt-7 h-12 px-6 text-base!")}
          <img src="/logo.svg" alt="" className="ending-mark" loading="lazy" />
        </section>
      </main>
      <nav className="dock landing-dock" aria-label="Page" inert={!past} data-shown={past ? "" : undefined}>
        {sections.map(([id, name]) => <a key={id} href={`#${id}`} className={id === "how" ? "max-sm:hidden" : ""}>{name}</a>)}
        {open("primary", "h-11 rounded-[1.4375rem]")}
      </nav>
    </div>
  );
}

const Words = ({ children, from = 0 }: { children: string; from?: number }) => children.split(" ").map((word, i) => <span key={i}><span className="word" style={{ "--i": from + i } as CSSProperties}>{word}</span> </span>);

function Opening({ place, leaving, children }: { place: RefObject<HTMLElement | null>; leaving: boolean; children: ReactNode }) {
  const words = useRef<HTMLDivElement>(null);
  return (
    <header ref={place} className="opening" data-part="block">
      <div className="opening-bar">
        <nav aria-label="On this page">{sections.map(([id, name]) => <a key={id} href={`#${id}`}>{name}</a>)}</nav>
        <span className="opening-logo" role="img" aria-label="Veyro" />
      </div>
      <div ref={words} className="opening-words">
        <h1><span className="block"><Words>Prove the tax.</Words></span><span className="block"><Words from={3}>Hide the</Words><span className="covered"><span className="word" style={{ "--i": 5 } as CSSProperties}>salary.</span><span className="cover" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} style={{ "--i": i } as CSSProperties} />)}</span></span></span></h1>
        <div className="opening-offer">
          <p>Pay your team on BNB Chain with every salary encrypted. Your auditor can still check the figures.</p>
          {children}
        </div>
      </div>
      <Art name="slip-wide" words={words} poster leaving={leaving} />
    </header>
  );
}

const viewers = [
  { name: "Anyone", sees: "The payroll, both wallets, their tax rates and that they were paid. No amounts." },
  { name: "You", sees: "Your own payslip. Not your colleague's, and not the total." },
  { name: "Auditor", sees: "Every figure in a payroll the company shared with them, so they can check the tax." },
] as const;
const COLLEAGUE = { gross: 3_100_000_000n, bps: 1500 };

function TryIt() {
  const [gross, setGross] = useState("4,200");
  const [rate, setRate] = useState("20");
  const [viewer, setViewer] = useState(0);
  const pay = parseAmount(gross), bps = parseRate(rate);
  const valid = pay !== null && bps !== null;
  const tax = valid ? taxOf(pay, bps) : 0n, theirs = COLLEAGUE.gross - taxOf(COLLEAGUE.gross, COLLEAGUE.bps);
  const mine = valid && viewer > 0, all = valid && viewer === 2;
  const net = valid ? pay - tax : 0n;
  return (
    <section id="try" className="band">
      <div className="try">
        <div>
          <h2>Type a salary.<br />See who can read it.</h2>
          <div className="mt-7 grid max-w-md grid-cols-[1fr_7rem] gap-3">
            <div><label htmlFor="try-gross" className="text-sm font-medium">Your gross pay, cUSDC</label><input id="try-gross" className={`${field} mt-1 h-13 text-lg`} value={gross} inputMode="decimal" autoComplete="off" aria-invalid={pay === null} aria-describedby={pay === null ? "try-gross-error" : undefined} onChange={(e) => setGross(e.target.value)} />{pay === null && <FieldError id="try-gross-error">Enter an amount</FieldError>}</div>
            <div><label htmlFor="try-rate" className="text-sm font-medium">Tax rate, %</label><input id="try-rate" className={`${field} mt-1 h-13 text-lg`} value={rate} inputMode="decimal" autoComplete="off" aria-invalid={bps === null} aria-describedby={bps === null ? "try-rate-error" : undefined} onChange={(e) => setRate(e.target.value)} />{bps === null && <FieldError id="try-rate-error">Enter 0 to 100</FieldError>}</div>
          </div>
          <p className="mt-3 text-sm text-muted">An example on this page. Nothing is sent.</p>
          <div className="mt-8 max-w-md">
          <fieldset className="viewers">
            <legend className="mb-1.5 text-sm font-medium">Who is looking</legend>
            <div><span className="viewers-lens" style={{ transform: `translateX(${viewer * 100}%)` }} aria-hidden="true" />
            {viewers.map(({ name }, i) => <label key={name} data-on={i === viewer ? "" : undefined}><input type="radio" name="viewer" className="sr-only" checked={i === viewer} onChange={() => setViewer(i)} />{name}</label>)}</div>
          </fieldset>
            <p className="min-h-20 text-lg" aria-live="polite">{viewers[viewer]!.sees}</p>
          </div>
        </div>
        <div>
          <Statement art="slip" total="Your net pay" value={mine ? net : undefined} facts={[{ name: "Gross pay", value: <Amount value={mine ? pay : undefined} /> }, { name: "Tax withheld", value: <Amount value={mine ? tax : undefined} /> }]} />
          <Box className="mt-3 py-1.5"><dl>
            <Row name="A colleague's net pay" value={all ? theirs : undefined} />
            <Row name="Total tax withheld" value={all ? tax + taxOf(COLLEAGUE.gross, COLLEAGUE.bps) : undefined} />
          </dl></Box>
        </div>
      </div>
    </section>
  );
}
const Row = ({ name, value }: { name: string; value?: bigint }) => <div className="flex min-h-14 items-center justify-between gap-4 border-t border-line first:border-0"><dt className="text-muted">{name}</dt><dd className="font-display text-lg font-semibold"><Amount value={value} /></dd></div>;

type Stage = { name: string; art: ArtName; does: string; seen: string; hidden: string };
const stages: Stage[] = [
  { name: "Create", art: "typewriter", does: "Pick who to pay and type the amounts. Your browser encrypts them before anything is sent.", seen: "Payroll name, wallets, tax rates", hidden: "Every amount" },
  ...(hasServer ? [{ name: "Approve", art: "badge", does: "A second person signs off. Whoever made the payroll cannot approve it.", seen: "Nothing", hidden: "Who signed off, and when" } satisfies Stage] : []),
  { name: "Check the budget", art: "vault", does: "The contract compares the encrypted total with your encrypted cap, without opening either.", seen: "Yes or no", hidden: "The total and the cap" },
  { name: "Pay", art: "queue", does: "One transaction sends net pay to everyone, up to 12 people, and books the tax.", seen: "Who was paid and when", hidden: "How much" },
  { name: "Audit", art: "ledger", does: "Share a payroll with an auditor you approve. They read each figure and check that the tax adds up.", seen: "Which auditor, which payroll", hidden: "The figures, from everyone else" },
];

function Card({ stage, open, onOpen }: { stage: Stage; open: boolean; onOpen: () => void }) {
  const words = useRef<HTMLHeadingElement>(null);
  return (
    <li data-open={open ? "" : undefined}>
      <h3 ref={words}><button type="button" aria-expanded={open} onClick={onOpen}>{stage.name}</button></h3>
      {open && <div className="stage"><p>{stage.does}</p><dl><div><dt>Public</dt><dd>{stage.seen}</dd></div><div><dt>Private</dt><dd>{stage.hidden}</dd></div></dl></div>}
      <Art key={open ? "open" : "shut"} name={stage.art} words={open ? undefined : words} />
    </li>
  );
}

/** A row of cards. The open one is orange and shows its picture. The others wait as paper, and grow in place when they are picked. */
function How() {
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const show = (i: number) => {
    if (i === at) return;
    if (!document.startViewTransition || calm()) return setAt(i);
    const root = document.documentElement, cards = [...list.current!.children] as HTMLElement[];
    root.dataset.move = "cards";
    cards.forEach((card, n) => card.style.setProperty("view-transition-name", `card-${n}`));
    const change = document.startViewTransition(() => flushSync(() => setAt(i)));
    change.ready.catch(() => {});
    change.finished.finally(() => {
      cards.forEach((card) => card.style.removeProperty("view-transition-name"));
      if (root.dataset.move === "cards") delete root.dataset.move;
    });
  };
  return (
    <section id="how" className="band">
      <h2>From typed salary<br />to checked tax</h2>
      <ul ref={list} className="stages">
        {stages.map((stage, i) => (
          <Card key={stage.name} stage={stage} open={i === at} onOpen={() => show(i)} />
        ))}
      </ul>
    </section>
  );
}

const contracts = [
  ["Payroll", "Holds the money, the runs and the encrypted payslips", VAULT],
  ["Auditor list", "Who may be shown a payroll", COMPLIANCE],
  ["cUSDC", "Test USDC with encrypted balances", CUSDC],
  ["Test USDC", "What cUSDC is made from", USDC],
] as const;

function Contracts() {
  return (
    <section className="band contracts">
      <div><h2>Read it on chain</h2><p className="mt-4 max-w-sm text-lg text-muted">Veyro runs on BNB Smart Chain testnet. Zama's encryption lets the contract do the math on amounts it cannot read.</p></div>
      <ul>{contracts.map(([name, does, address]) => <li key={name}><a href={addressUrl(address)} target="_blank" rel="noreferrer"><span><span className="block text-lg font-semibold">{name}</span><span className="block text-muted">{does}</span></span><span className="num whitespace-nowrap underline decoration-field underline-offset-4">{shorten(address)}</span></a></li>)}</ul>
    </section>
  );
}

const questions = [
  ["Can I pay real salaries with it today?", "No. Veyro runs on a test network, with test money that has no value. The contracts have not been audited."],
  ["What can the public see?", "The payroll's name, each wallet, each tax rate, whether the total was under the cap, and that people were paid. No amounts."],
  ["Who can read a salary?", "The person who earns it, the company's owner, and any auditor the owner shared that payroll with. Each unlocks it with a signature in their own wallet."],
  ["Can I take back what I shared with an auditor?", "No. Sharing a payroll is permanent, because it cannot be unseen. You can remove an auditor, and then nothing new can be shared with them."],
  ["What if payroll is short of money?", "Veyro adds up what payroll holds before it offers to pay, and stops you if it is short. The token itself would send zero without an error."],
  ["Can I withdraw money from payroll?", "Not in this version. Money you send to the contract only leaves as pay, so send what you need."],
  ...(hasServer ? [["What does your server know?", "Names, tax rates, roles and approvals. It never receives an amount, only the encrypted reference the contract made."]] : []),
] as [string, string][];

function Questions() {
  return (
    <section id="questions" className="band questions">
      <h2>Questions</h2>
      <div>{questions.map(([ask, answer]) => <details key={ask} className="group"><summary>{ask}<More /></summary><p>{answer}</p></details>)}</div>
    </section>
  );
}
