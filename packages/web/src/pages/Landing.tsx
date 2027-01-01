import { useEffect, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { ArrowRight, AtSign, CircleCheck, CirclePause, EyeOff, FileText, HandCoins, Lock, ReceiptText, ScanFace, ShieldCheck, Vault, Zap, type LucideIcon } from "lucide-react";
import { addressUrl, CUSDC, USDC, VEYRO_VAULTS } from "../lib/links";
import { loadApp } from "../lib/load";
import { parseAmount, parseRate, shorten, taxOf } from "../lib/payroll";
import { Amount, buttonLook, field, FieldError, More } from "../ui";
import { Choices } from "../ui/Choices";
import { calm, useGo } from "../ui/motion";

const sections = [["top", "Home"], ["features", "Features"], ["try", "Try it"], ["how", "How it works"], ["questions", "Questions"]] as const;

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

  // Every block fades and rises in each time it enters the window, and resets once it leaves, so
  // scrolling back up or down animates it again.
  useEffect(() => {
    const items = Array.from(document.querySelectorAll<HTMLElement>(".landing [data-reveal]"));
    if (!("IntersectionObserver" in window) || calm()) { items.forEach((el) => el.setAttribute("data-shown", "")); return; }
    const watch = new IntersectionObserver(
      (entries) => entries.forEach((entry) => entry.isIntersecting ? entry.target.setAttribute("data-shown", "") : entry.target.removeAttribute("data-shown")),
      { rootMargin: "-6% 0px -8% 0px", threshold: 0.08 },
    );
    items.forEach((el) => watch.observe(el));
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
        <Features />
        <Why />
        <TryIt />
        <How />
        <Contracts />
        <Questions />
        <section className="ending" id="start" data-spy>
          <Dunes />
          <h2 data-reveal>How will you use Veyro?</h2>
          <p className="mt-4 mb-7 max-w-md text-muted" data-reveal style={{ "--d": 1 } as CSSProperties}>A passkey is your wallet, and Veyro pays the network fee. The test money is free and has no value.</p>
          <div className="flex w-full justify-center" data-reveal style={{ "--d": 2 } as CSSProperties}><Choices onPick={(to, event) => void enter(event, to)} /></div>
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
        <h1><span className="block"><Words>Pay your team.</Words></span><span className="block"><Words from={3}>Pay businesses.</Words></span><span className="block"><Words from={5}>Hide the</Words><span className="covered"><span className="word" style={{ "--i": 7 } as CSSProperties}>amounts.</span><span className="cover" aria-hidden="true">{[0, 1, 2, 3, 4, 5, 6].map((i) => <i key={i} style={{ "--i": i } as CSSProperties} />)}</span></span></span></h1>
        <p>Confidential payroll and B2B payments for African businesses on BNB Chain. Everyone can see that you paid. Only the two sides see how much.</p>
        {children}
      </div>
      <div className="scene" data-part="block">
        <Dunes now />
        <p className="tab">The app, with test data</p>
        <div className="window">
          <div className="window-bar" aria-hidden="true"><span className="dots"><i /><i /><i /></span><span className="address"><Lock />Veyro</span></div>
          <picture className="contents"><source media="(max-width: 47.99rem)" srcSet="/shots/run-phone.webp" /><img src="/shots/dashboard.webp" alt="The Veyro dashboard, unlocked by the business: what is available, what is open to pay, the two accounts and the months paid." /></picture>
        </div>
      </div>
      <div className="parts" data-reveal><p>Built with</p><ul>{parts.map(([name, mark]) => <li key={name}><img src={mark} alt={name === "Zama" ? name : ""} />{name !== "Zama" && name}</li>)}</ul></div>
    </section>
  );
}

/** Everything the app does: passkey sign-in and sponsored fees first, then the money features. */
type Feature = { icon: LucideIcon; title: string; text: string; kind?: "lead" | "wide" };
const features: Feature[] = [
  { icon: ScanFace, kind: "lead", title: "Sign in with a passkey", text: "No browser wallet, no seed phrase, no extension. Your fingerprint, Face ID or device PIN creates a secure wallet for you, and one free signature signs you in." },
  { icon: Zap, kind: "lead", title: "Veyro pays the network fee", text: "Your wallet never needs test BNB. On the first payment it is upgraded in place to a smart account, and Veyro covers every network fee after that." },
  { icon: Lock, title: "Encrypted payroll", text: "Type each gross salary; the browser encrypts it before anything is sent. Tax, net pay and totals are worked out on encrypted numbers, and each employee decrypts only their own payslip." },
  { icon: ShieldCheck, title: "A budget check that reveals one bit", text: "Set an encrypted cap per run. The contract answers only whether the run fits — yes or no — without opening the total or the cap." },
  { icon: ReceiptText, title: "B2B bills", text: "Invoice totals and withholding tax stay encrypted end to end. Pay one bill, or up to ten in a single atomic batch." },
  { icon: AtSign, title: "Business partners by @username", text: "Add another Veyro business by its business username — no wallet addresses to copy or verify." },
  { icon: HandCoins, title: "Get paid", text: "Bills other businesses send you appear under Get paid. See their status and decrypt only your own amounts." },
  { icon: FileText, title: "Payslips for employees", text: "Each person claims their @username with a private, single-use invite link and unlocks only their own payslips." },
  { icon: CircleCheck, title: "One owner reviews and confirms", text: "The owner checks each payroll run or bill in Veyro before it can be paid — no second approver to chase." },
  { icon: CirclePause, title: "Emergency pause", text: "The owner can pause a vault at any time; cancelling and the budget-check steps stay available." },
  { icon: Vault, kind: "wide", title: "A vault pair for every business", text: "VeyroVaults gives each business its own payroll vault and bills vault. Convert test USDC to cUSDC, then send an encrypted deposit to either one." },
  { icon: EyeOff, kind: "wide", title: "Private amounts, public proof", text: "Everyone can see who was paid and when. How much stays encrypted — even the server never receives an amount." },
];

function Features() {
  return (
    <section id="features" data-spy className="band features" aria-labelledby="features-title">
      <div className="lead" data-reveal><h2 id="features-title">Everything a private finance team needs.</h2><p>Payroll, bills and getting paid — with a passkey instead of a browser wallet, and network fees Veyro covers.</p></div>
      <ul className="features-grid">
        {features.map(({ icon: Icon, title, text, kind }, i) => (
          <li key={title} className="feature" data-kind={kind} data-reveal style={{ "--d": i % 4 } as CSSProperties}>
            <Icon aria-hidden="true" />
            <h3>{title}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The scale of on-chain payments in Africa, from the reports that measured it. */
const CHAINALYSIS = "https://www.chainalysis.com/blog/sub-saharan-africa-crypto-adoption-2026/";
const WORLD_BANK = "https://remittanceprices.worldbank.org/";
const figures = [
  { value: "$101B", note: "in crypto value received across Sub-Saharan Africa from July 2025 to June 2026, up 13.4%: the fastest-growing region in the world.", from: "Chainalysis, Oct 2026", href: CHAINALYSIS },
  { value: "$14.6B", note: "in stablecoins received peer-to-peer in the region in 2026, more than six times the $2.3 billion of 2022.", from: "Chainalysis, Oct 2026", href: CHAINALYSIS },
  { value: "8.46%", note: "average cost of sending $200 to Sub-Saharan Africa in Q3 2025, the highest of any region. The global average is 6.36%; the UN target is 3%.", from: "World Bank, Q3 2025", href: WORLD_BANK },
] as const;

/** One thing that goes wrong when a business pays on a public chain, and what Veyro does instead. */
const switches = [
  {
    problem: "Your payroll is a public record.",
    exposed: "On a transparent chain, anyone with the address can read each salary, each tax rate and the whole wage bill: your team, your competitors, your business partners.",
    answer: "Salaries only the two sides can read.",
    fix: "Every gross, tax and net figure is encrypted in the browser before it reaches the chain. The contract checks your budget cap without opening either number. Only you and each employee can decrypt their own pay.",
  },
  {
    problem: "A B2B bill shows your margins.",
    exposed: "Paying a bill on-chain writes the amount, the withholding tax and the date into a public ledger. Anyone can see what you agreed to, what you kept back and what your business partners charge.",
    answer: "Bills that stay between you and your business partner.",
    fix: "Bill totals and withholding tax are encrypted end to end. Your business partner opens their own bill under Get paid with their wallet. Everyone else sees that it was paid, never how much.",
  },
  {
    problem: "Moving money across Africa costs the most.",
    exposed: "Sending $200 to Sub-Saharan Africa costs 8.46% on average, the highest of any region and nearly three times the UN's 3% target. That comes off every payslip and every B2B payment.",
    answer: "One transaction for the whole payroll.",
    fix: "Up to 12 employees are paid in a single BNB Chain transaction, and a B2B bill is one transaction too. No bank in the middle and no percentage taken. On this test network, Veyro pays the network fee, so you can start with a passkey and no test BNB.",
  },
] as const;

function Why() {
  return (
    <section id="why" data-spy className="band why" aria-labelledby="why-title">
      <div className="lead" data-reveal>
        <h2 id="why-title">Africa already pays on chain.<br />Everyone can read it.</h2>
        <p>Stablecoins are how African businesses hold dollars, pay staff and make B2B payments. On a public chain, every one of those amounts is on show.</p>
      </div>
      <ul className="figures">
        {figures.map((figure, i) => (
          <li key={figure.value} data-reveal style={{ "--d": i } as CSSProperties}>
            <p className="figure num">{figure.value}</p>
            <p className="note">{figure.note}</p>
            <a className="from" href={figure.href} target="_blank" rel="noreferrer">{figure.from}<span aria-hidden="true"> ↗</span></a>
          </li>
        ))}
        <li className="us" data-reveal style={{ "--d": 3 } as CSSProperties}>
          <p className="figure num">$0</p>
          <p className="note">of your salaries, tax or B2B bills is visible on chain. Veyro encrypts every amount in the browser before it is sent.</p>
          <p className="from">With Veyro</p>
        </li>
      </ul>
      <div className="switches">
        {switches.map(({ problem, exposed, answer, fix }, i) => (
          <div key={problem} className="switch-row" data-reveal style={{ "--d": i % 2 } as CSSProperties}>
            <div className="switch-side" data-side="problem">
              <p className="switch-tag">The problem</p>
              <h3>{problem}</h3>
              <p>{exposed}</p>
            </div>
            <span className="switch-arrow" aria-hidden="true"><ArrowRight /></span>
            <div className="switch-side" data-side="fix">
              <p className="switch-tag">With Veyro</p>
              <h3>{answer}</h3>
              <p>{fix}</p>
            </div>
          </div>
        ))}
      </div>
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
      <div className="lead" data-reveal><h2>Type a salary.<br />See who can read it.</h2><p>On chain, a payslip is public and its amounts are not. Who can open them depends on who is asking.</p></div>
      <div className="try">
        <div data-reveal>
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
        <div className="scene" data-reveal style={{ "--d": 1 } as CSSProperties}>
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
  { name: "Confirm", shot: "confirm", does: "You unlock the amounts, check them and confirm in Veyro before the app offers payment. Confirmation is an app-level review step.", seen: "Payroll name, wallets, tax rates", hidden: "Your check, and every amount" },
  { name: "Check the budget", shot: "budget", does: "The contract compares the encrypted total with your encrypted cap, without opening either.", seen: "Yes or no", hidden: "The total and the cap" },
  { name: "Pay", shot: "pay", does: "One transaction sends net pay to everyone, up to 12 people, and books the tax.", seen: "Who was paid and when", hidden: "How much" },
  { name: "Payslip", shot: "payslip", does: "Each employee opens their own payslip with a signature. A business partner opens their own bill the same way.", seen: "That it was sent", hidden: "The pay and the tax, from everyone else" },
];

function How() {
  const [at, setAt] = useState(0);
  const { name, shot } = stages[at]!;
  return (
    <section id="how" data-spy className="band">
      <div className="lead" data-reveal><h2>From typed salary<br />to private payslip</h2><p>{stages.length} steps, with what the public sees and what stays private at each one.</p></div>
      <div className="how">
        <ol className="stages" data-reveal>
          {stages.map((stage, i) => (
            <li key={stage.name} data-open={i === at ? "" : undefined}>
              <h3><button type="button" aria-expanded={i === at} onClick={() => setAt(i)}>{stage.name}</button></h3>
              {i === at && <div className="stage"><p>{stage.does}</p><dl><div><dt>Public</dt><dd>{stage.seen}</dd></div><div><dt>Private</dt><dd>{stage.hidden}</dd></div></dl></div>}
            </li>
          ))}
        </ol>
        <div className="scene" data-reveal style={{ "--d": 1 } as CSSProperties}><Dunes /><img key={shot} src={`/shots/${shot}.webp`} alt={`The ${name.toLowerCase()} step in the app. Test data.`} className="screen" loading="lazy" /></div>
      </div>
    </section>
  );
}

const contracts = [
  ["VeyroVaults", "Creates each business's own payroll vault and bills vault", VEYRO_VAULTS],
  ["cUSDC", "Test USDC with encrypted balances", CUSDC],
  ["Test USDC", "What cUSDC is made from", USDC],
] as const;

function Contracts() {
  return (
    <section className="band contracts">
      <div className="lead" data-reveal><h2>Read it on chain</h2><p>Veyro runs on BNB Smart Chain testnet. Zama's encryption lets the contract do the math on amounts it cannot read.</p></div>
      <ul>{contracts.map(([name, does, address], i) => <li key={name} data-reveal style={{ "--d": i } as CSSProperties}><a href={addressUrl(address)} target="_blank" rel="noreferrer"><span><span className="block font-semibold">{name}</span><span className="block text-muted">{does}</span></span><span className="num whitespace-nowrap underline decoration-field underline-offset-4">{shorten(address)}</span></a></li>)}</ul>
    </section>
  );
}

const questions = [
  ["Can I pay real salaries with it today?", "No. Veyro runs on a test network, with test money that has no value. The contracts have not been audited."],
  ["Do I need a browser wallet or test BNB?", "No. Continue with a passkey (fingerprint, Face ID or your device PIN) and Veyro creates a Privy wallet for you — nothing to install. Already have a browser wallet? You can connect that instead. Network fees on this test network are paid for you, so you never need test BNB."],
  ["What can the public see?", "The payroll's name, each wallet, each tax rate, whether the total was under the cap, and that people were paid. No amounts."],
  ["Who can read a salary?", "The person who earns it and the business that pays it. Each unlocks it with a signature in their own wallet."],
  ["How do I pay another business?", "Add it as a business partner with its business username. It then sees your bills under Get paid, and reads the amounts with its own wallet."],
  ["Can any business run payroll here?", "Yes. Each business creates its own payroll vault and bills vault, and only that business wallet can pay from them."],
  ["What if payroll is short of money?", "Veyro checks the gross amount, including tax that must stay reserved, before it offers to pay. The token itself would send zero without an error, so do not bypass the app check."],
  ["Can I withdraw money from payroll?", "Not in this version. Money you send to the contract only leaves as pay, so send what you need."],
  ["What does your server know?", "Names, usernames, tax rates and due dates. It never receives an amount, only the encrypted reference the contract made."],
] as const;

function Questions() {
  return (
    <section id="questions" data-spy className="band questions">
      <h2 data-reveal>Questions</h2>
      <div>{questions.map(([ask, answer], i) => <details key={ask} className="group" data-reveal style={{ "--d": i % 3 } as CSSProperties}><summary>{ask}<More /></summary><p>{answer}</p></details>)}</div>
    </section>
  );
}
