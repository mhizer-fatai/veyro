import { useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { ArrowRight, Lock } from "lucide-react";
import { addressUrl, CUSDC, INVOICES, USDC, VAULT } from "../lib/links";
import { loadApp } from "../lib/load";
import { parseAmount, parseRate, shorten, taxOf } from "../lib/payroll";
import { Amount, buttonLook, field, FieldError, More } from "../ui";
import { Choices } from "../ui/Choices";
import { calm, useGo } from "../ui/motion";

const sections = [["top", "Home"], ["try", "Try it"], ["how", "How it works"], ["questions", "Questions"]] as const;

/** The public page. Every claim on it is something the contract or the app does today. */
export function Landing() {
  const { go } = useGo();
  const [leaving, setLeaving] = useState(false);
  const [here, setHere] = useState("top"); // the section in the middle of the window

  useEffect(() => {
    const watch = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && setHere(e.target.id)), { rootMargin: "-45% 0px -54%" });
    document.querySelectorAll(".landing [data-spy]").forEach((part) => watch.observe(part));
    return () => watch.disconnect();
  }, []);

  /** From the first screen the camera rushes into the dunes, and the app opens out of them. */
  const enter = async (e: MouseEvent, to = "/app") => {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const rush = here === "top" && !calm();
    if (rush) setLeaving(true);
    try {
      await Promise.all([loadApp(), rush && new Promise((done) => setTimeout(done, 470))]);
      go(to, "match");
    } catch {
      location.assign(to); // the download failed: let the browser try
    }
  };
  const open = (className: string, children: ReactNode = "Get started") => <a href="/app" onClick={(e) => void enter(e)} onPointerEnter={() => void loadApp().catch(() => {})} className={`${buttonLook("primary")} rounded-full! ${className}`}>{children}</a>;

  return (
    <div className="landing" data-leaving={leaving ? "" : undefined}>
      <a href="#try" className="skip">Skip to content</a>
      <header className="landing-bar">
        <a href="#top" className="landing-logo"><img src="/logo.svg" alt="Veyro, back to top" /></a>
        <nav aria-label="On this page">{sections.map(([id, name]) => <a key={id} href={`#${id}`} aria-current={here === id ? "true" : undefined}>{name}</a>)}</nav>
        {open(`landing-go px-5! ${here === "top" ? "max-md:hidden!" : ""}`)}
      </header>
      <main className="sheet">
        <Opening>{open("h-13! pr-1.75! pl-6! text-base!", <>Get started<span className="go"><ArrowRight aria-hidden="true" /></span></>)}</Opening>
        <TryIt />
        <How />
        <Contracts />
        <Questions />
        <section className="ending" id="start" data-spy>
          <Dunes />
          <h2>How will you use Veyro?</h2>
          <p className="mt-4 mb-7 max-w-md text-muted">You need a browser wallet. The test money is free and has no value.</p>
          <Choices onPick={(to, event) => void enter(event, to)} />
          <span className="ending-mark" aria-hidden="true" />
        </section>
      </main>
    </div>
  );
}

const Words = ({ children, from = 0 }: { children: string; from?: number }) => children.split(" ").map((word, i) => <span key={i}><span className="word" style={{ "--i": from + i } as CSSProperties}>{word}</span> </span>);

const Dunes = ({ now }: { now?: boolean }) => <picture><source media="(max-width: 47.99rem)" srcSet="/photo/dunes-tall.webp" /><img src="/photo/dunes.webp" alt="" className="land" loading={now ? "eager" : "lazy"} /></picture>;

/** What Veyro is made with, under its own marks. */
const parts = [["BNB Chain", "/marks/bnbchain.svg"], ["Zama", "/marks/zama.svg"], ["OpenZeppelin", "/marks/openzeppelin.svg"]] as const;

function Opening({ children }: { children: ReactNode }) {
  return (
    <section id="top" className="opening" data-spy>
      <div className="opening-words">
        <h1><span className="block"><Words>Pay everyone.</Words></span><span className="block"><Words from={2}>Hide the</Words><span className="covered"><span className="word" style={{ "--i": 4 } as CSSProperties}>amount.</span><span className="cover" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} style={{ "--i": i } as CSSProperties} />)}</span></span></span></h1>
        <p>Run payroll and pay supplier bills on BNB Chain. Everyone can see that you paid. Only the two sides see how much.</p>
        {children}
      </div>
      <div className="scene" data-part="block">
        <Dunes now />
        <p className="tab">The app, with test data</p>
        <div className="window">
          <div className="window-bar" aria-hidden="true"><span className="dots"><i /><i /><i /></span><span className="address"><Lock />Veyro</span></div>
          <picture className="contents"><source media="(max-width: 47.99rem)" srcSet="/shots/run-phone.webp" /><img src="/shots/dashboard.webp" alt="The Veyro dashboard, unlocked by the business: what is available, what is open to pay, the active payroll and the next payment." /></picture>
        </div>
      </div>
      <div className="parts"><p>Built with</p><ul>{parts.map(([name, mark]) => <li key={name}><img src={mark} alt={name === "Zama" ? name : ""} />{name !== "Zama" && name}</li>)}</ul></div>
    </section>
  );
}

const viewers = [
  { name: "Anyone", sees: "The payroll, both wallets, their tax rates and that they were paid. No amounts." },
  { name: "You", sees: "Your own payslip. Not your colleague's, and not the total." },
  { name: "Your employer", sees: "Every figure in the payroll they created, and the tax to set aside." },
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
    <section id="try" data-spy className="band">
      <div className="lead"><h2>Type a salary.<br />See who can read it.</h2><p>On chain, a payslip is public and its amounts are not. Who can open them depends on who is asking.</p></div>
      <div className="try">
        <div>
          <div className="grid max-w-md grid-cols-[1fr_7rem] gap-3">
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
            <p className="min-h-18 text-[1.0625rem]" aria-live="polite">{viewers[viewer]!.sees}</p>
          </div>
        </div>
        <div className="scene">
          <Dunes />
          <div className="screen payslip">
            <p className="font-medium">Your net pay, cUSDC</p>
            <p className="mt-2 text-4xl font-semibold tracking-[-0.04em] sm:text-5xl"><Amount value={mine ? net : undefined} /></p>
            <dl className="mt-6">
              <Row name="Your gross pay" value={mine ? pay : undefined} />
              <Row name="Your tax withheld" value={mine ? tax : undefined} />
              <Row name="A colleague's net pay" value={all ? theirs : undefined} />
              <Row name="Total tax withheld" value={all ? tax + taxOf(COLLEAGUE.gross, COLLEAGUE.bps) : undefined} />
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}
const Row = ({ name, value }: { name: string; value?: bigint }) => <div className="flex min-h-14 items-center justify-between gap-4 border-t border-line"><dt className="text-muted">{name}</dt><dd className="text-lg font-semibold"><Amount value={value} /></dd></div>;

type Stage = { name: string; shot: string; does: string; seen: string; hidden: string };
const stages: Stage[] = [
  { name: "Create", shot: "create", does: "Type what each employee earns. Your browser encrypts them before anything is sent.", seen: "Payroll name, wallets, tax rates", hidden: "Every amount" },
  { name: "Confirm", shot: "confirm", does: "You unlock the amounts, check them and confirm. Nothing can be paid before that.", seen: "Nothing", hidden: "Your check, and every amount" },
  { name: "Check the budget", shot: "budget", does: "The contract compares the encrypted total with your encrypted cap, without opening either.", seen: "Yes or no", hidden: "The total and the cap" },
  { name: "Pay", shot: "pay", does: "One transaction sends net pay to everyone, up to 12 people, and books the tax.", seen: "Who was paid and when", hidden: "How much" },
  { name: "Payslip", shot: "payslip", does: "Each employee opens their own payslip with a signature. A supplier opens their own bill the same way.", seen: "That it was sent", hidden: "The pay and the tax, from everyone else" },
];

function How() {
  const [at, setAt] = useState(0);
  const { name, shot } = stages[at]!;
  return (
    <section id="how" data-spy className="band">
      <div className="lead"><h2>From typed salary<br />to private payslip</h2><p>{stages.length} steps, with what the public sees and what stays private at each one.</p></div>
      <div className="how">
        <ol className="stages">
          {stages.map((stage, i) => (
            <li key={stage.name} data-open={i === at ? "" : undefined}>
              <h3><button type="button" aria-expanded={i === at} onClick={() => setAt(i)}>{stage.name}</button></h3>
              {i === at && <div className="stage"><p>{stage.does}</p><dl><div><dt>Public</dt><dd>{stage.seen}</dd></div><div><dt>Private</dt><dd>{stage.hidden}</dd></div></dl></div>}
            </li>
          ))}
        </ol>
        <div className="scene"><Dunes /><img key={shot} src={`/shots/${shot}.webp`} alt={`The ${name.toLowerCase()} step in the app. Test data.`} className="screen" loading="lazy" /></div>
      </div>
    </section>
  );
}

const contracts = [
  ["Payroll", "Holds the money, the runs and the encrypted payslips", VAULT],
  ["Bills", "Holds the money for suppliers and the encrypted bills", INVOICES],
  ["cUSDC", "Test USDC with encrypted balances", CUSDC],
  ["Test USDC", "What cUSDC is made from", USDC],
] as const;

function Contracts() {
  return (
    <section className="band contracts">
      <div className="lead"><h2>Read it on chain</h2><p>Veyro runs on BNB Smart Chain testnet. Zama's encryption lets the contract do the math on amounts it cannot read.</p></div>
      <ul>{contracts.map(([name, does, address]) => <li key={name}><a href={addressUrl(address)} target="_blank" rel="noreferrer"><span><span className="block font-semibold">{name}</span><span className="block text-muted">{does}</span></span><span className="num whitespace-nowrap underline decoration-field underline-offset-4">{shorten(address)}</span></a></li>)}</ul>
    </section>
  );
}

const questions = [
  ["Can I pay real salaries with it today?", "No. Veyro runs on a test network, with test money that has no value. The contracts have not been audited."],
  ["What can the public see?", "The payroll's name, each wallet, each tax rate, whether the total was under the cap, and that people were paid. No amounts."],
  ["Who can read a salary?", "The person who earns it and the business that pays it. Each unlocks it with a signature in their own wallet."],
  ["How do I pay another business?", "Add it as a supplier with its business username. It then sees your bills under Get paid, and reads the amounts with its own wallet."],
  ["Can any business run payroll here?", "Not yet. This version has one shared pair of payment contracts, and only the wallet that owns them can pay. Every other business can set up its people and suppliers, and get paid."],
  ["What if payroll is short of money?", "Veyro adds up what payroll holds before it offers to pay, and stops you if it is short. The token itself would send zero without an error."],
  ["Can I withdraw money from payroll?", "Not in this version. Money you send to the contract only leaves as pay, so send what you need."],
  ["What does your server know?", "Names, usernames, tax rates and due dates. It never receives an amount, only the encrypted reference the contract made."],
] as const;

function Questions() {
  return (
    <section id="questions" data-spy className="band questions">
      <h2>Questions</h2>
      <div>{questions.map(([ask, answer]) => <details key={ask} className="group"><summary>{ask}<More /></summary><p>{answer}</p></details>)}</div>
    </section>
  );
}
