import { useDocumentTitle, useScrolled } from "../lib/hooks";
import { Icon, type IconName } from "../components/Icon";
import { AlertBanner, Button, Logo, NetworkPill } from "../components/ui";

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

const STEPS: Array<{ n: string; icon: IconName; title: string; body: string }> = [
  {
    n: "01",
    icon: "lock",
    title: "Encrypt on your device",
    body: "Salaries, tax withheld and invoice amounts are encrypted with Zama FHEVM before they ever reach a contract. Only ciphertext handles go on-chain.",
  },
  {
    n: "02",
    icon: "inbox",
    title: "Approve in the open",
    body: "Who gets paid, who approves and when stay visible. Maker-checker approvals work exactly as your finance controls require.",
  },
  {
    n: "03",
    icon: "shieldCheck",
    title: "Prove, don't reveal",
    body: "A 1-bit homomorphic check proves a payroll run fits the approved budget — without exposing payroll totals or headroom.",
  },
  {
    n: "04",
    icon: "eye",
    title: "Disclose selectively",
    body: "Employees and vendors choose who can decrypt a single payslip or invoice, for a bounded window, and can revoke it at any time.",
  },
];

const PUBLIC_ITEMS = [
  "Wallet addresses of counterparties",
  "Run status and approval decisions",
  "Invoice numbers, due dates and WHT rates",
  "Audit-log metadata (never amounts)",
];

const PRIVATE_ITEMS = [
  "Gross pay, net pay and tax withheld",
  "Invoice amount and payment totals",
  "Payroll run totals and tax escrow",
  "Budget headroom (only a 1-bit pass/fail is revealed)",
];

export function Landing({ onConnect, notice }: { onConnect: () => void; notice?: string | null }) {
  useDocumentTitle("Confidential payroll & B2B payments for African businesses");
  const scrolled = useScrolled(10);

  return (
    <div className="landing">
      <header className={`landing-nav ${scrolled ? "is-scrolled" : ""}`}>
        <div className="landing-nav__inner">
          <a href="#top" className="landing-nav__brand" aria-label="Veyro home">
            <Logo size={32} />
          </a>
          <nav className="landing-nav__links" aria-label="Page sections">
            <button type="button" onClick={() => scrollToId("how")}>
              How it works
            </button>
            <button type="button" onClick={() => scrollToId("privacy")}>
              Confidentiality
            </button>
            <button type="button" onClick={() => scrollToId("auditors")}>
              For auditors
            </button>
          </nav>
          <div className="landing-nav__actions">
            <span className="landing-nav__net">
              <NetworkPill compact />
            </span>
            <Button variant="dark" size="sm" icon="wallet" onClick={onConnect}>
              Connect wallet
            </Button>
          </div>
        </div>
      </header>

      <main id="top">
        {notice && (
          <div className="landing-notice">
            <AlertBanner tone="amber">
              <span>{notice}</span>
            </AlertBanner>
          </div>
        )}

        {/* ------------------------------------------------------------- Hero */}
        <section className="hero">
          <div className="hero__copy">
            <p className="eyebrow eyebrow--pill">
              <span className="eyebrow__dot" aria-hidden="true" />
              Confidential payroll &amp; B2B payments · BNB Smart Chain
            </p>
            <h1 className="hero__title">
              Payroll that
              <br />
              stays <span className="hero__mark">private.</span>
            </h1>
            <p className="hero__sub">
              Veyro lets African businesses run compliant payroll and pay vendors in stablecoins — while salaries, tax
              and invoice amounts stay encrypted on-chain. Counterparties, approvals and controls remain visible to the
              people who need them.
            </p>
            <div className="hero__cta">
              <Button variant="dark" size="lg" icon="wallet" onClick={onConnect}>
                Connect wallet
              </Button>
              <Button variant="ghost" size="lg" icon="arrowRight" onClick={() => scrollToId("how")}>
                See how it works
              </Button>
            </div>
            <ul className="hero__meta">
              <li>
                <Icon name="lock" size={15} /> Zama FHEVM · ERC-7984
              </li>
              <li>
                <Icon name="shieldCheck" size={15} /> Wallet-only sign-in (SIWE)
              </li>
              <li>
                <Icon name="building" size={15} /> PAYE &amp; WHT · 4 African tax templates
              </li>
            </ul>
          </div>

          <div className="hero__visual" aria-hidden="true">
            <div className="preview-card">
              <div className="preview-card__head">
                <div>
                  <span className="preview-card__eyebrow">Payroll run</span>
                  <strong>March salaries</strong>
                </div>
                <span className="pill pill--amber pill--dot">Awaiting approval</span>
              </div>

              <div className="preview-card__rows">
                {[
                  { who: "Employee 01", role: "Operations", handle: "0x8f3a…d2c1" },
                  { who: "Employee 02", role: "Finance", handle: "0x1c77…9be4" },
                  { who: "Employee 03", role: "Sales", handle: "0xb40e…77aa" },
                ].map((row) => (
                  <div className="preview-row" key={row.who}>
                    <span className="avatar avatar--mint">{row.who.slice(-2)}</span>
                    <span className="preview-row__who">
                      <strong>{row.who}</strong>
                      <small>{row.role}</small>
                    </span>
                    <span className="enc-pill">
                      <Icon name="lock" size={12} />
                      <span className="enc-pill__text mono">{row.handle}</span>
                    </span>
                  </div>
                ))}
              </div>

              <div className="preview-card__proof">
                <span className="preview-card__proof-icon">
                  <Icon name="shieldCheck" size={17} />
                </span>
                <div>
                  <strong>Budget proof</strong>
                  <small>Encrypted 1-bit check · passed</small>
                </div>
                <Icon name="checkCircle" size={20} />
              </div>
            </div>

            <div className="float-chip float-chip--lock">
              <span className="float-chip__icon">
                <Icon name="lock" size={15} />
              </span>
              <div>
                <strong>Amounts encrypted</strong>
                <small>FHE ciphertext on-chain</small>
              </div>
            </div>
            <div className="float-chip float-chip--eye">
              <span className="float-chip__icon float-chip__icon--mint">
                <Icon name="eye" size={15} />
              </span>
              <div>
                <strong>Approvals visible</strong>
                <small>Maker-checker enforced</small>
              </div>
            </div>
          </div>
        </section>

        {/* -------------------------------------------------------- Proof strip */}
        <section className="proof-strip" aria-label="Design guarantees">
          <div className="proof-strip__item">
            <strong>0</strong>
            <span>plaintext amounts stored in Veyro's backend — ever</span>
          </div>
          <div className="proof-strip__item">
            <strong>1 bit</strong>
            <span>is all the network learns from a budget check</span>
          </div>
          <div className="proof-strip__item">
            <strong>6 roles</strong>
            <span>Owner, Approver, Ops admin, Employee, Vendor, Auditor</span>
          </div>
          <div className="proof-strip__item">
            <strong>365 days</strong>
            <span>maximum disclosure window, revocable by the grantor</span>
          </div>
        </section>

        {/* ---------------------------------------------------------- How it works */}
        <section className="landing-section" id="how">
          <div className="landing-section__head">
            <p className="eyebrow">How it works</p>
            <h2 className="section-h2">Confidential by construction, compliant by design.</h2>
            <p className="section-lead">
              Veyro splits every payment into an encrypted part that stays secret and a coordination part that stays
              transparent. No one — not validators, not Veyro — can read the numbers.
            </p>
          </div>
          <div className="step-grid">
            {STEPS.map((step) => (
              <article className="step-card" key={step.n}>
                <div className="step-card__top">
                  <span className="step-card__icon">
                    <Icon name={step.icon} size={20} />
                  </span>
                  <span className="step-card__num">{step.n}</span>
                </div>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </article>
            ))}
          </div>
        </section>

        {/* --------------------------------------------------------- Confidentiality */}
        <section className="landing-section" id="privacy">
          <div className="privacy-grid">
            <div className="privacy-copy">
              <p className="eyebrow">Confidentiality</p>
              <h2 className="section-h2">What's public stays boring. What's private stays private.</h2>
              <p className="section-lead">
                Payroll and vendor payments need oversight, not exposure. Veyro keeps who-and-when visible while every
                amount remains an FHE ciphertext handled only by the confidential token contract.
              </p>
              <div className="privacy-note">
                <Icon name="info" size={16} />
                <p>
                  Tax is withheld homomorphically: the contract computes <span className="mono">gross × rate</span>{" "}
                  on encrypted values, so even Veyro never sees a salary.
                </p>
              </div>
            </div>
            <div className="privacy-columns">
              <div className="privacy-col privacy-col--public">
                <div className="privacy-col__head">
                  <span className="privacy-col__icon">
                    <Icon name="eye" size={17} />
                  </span>
                  <div>
                    <strong>Visible to the network</strong>
                    <small>Coordination &amp; accountability</small>
                  </div>
                </div>
                <ul>
                  {PUBLIC_ITEMS.map((item) => (
                    <li key={item}>
                      <Icon name="check" size={14} />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="privacy-col privacy-col--private">
                <div className="privacy-col__head">
                  <span className="privacy-col__icon">
                    <Icon name="lock" size={17} />
                  </span>
                  <div>
                    <strong>Encrypted on-chain</strong>
                    <small>FHEVM · ERC-7984 confidential token</small>
                  </div>
                </div>
                <ul>
                  {PRIVATE_ITEMS.map((item) => (
                    <li key={item}>
                      <Icon name="lock" size={14} />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* --------------------------------------------------------------- Auditors */}
        <section className="auditor-band" id="auditors">
          <div className="auditor-band__inner">
            <div className="auditor-band__copy">
              <p className="eyebrow eyebrow--onDark">For auditors</p>
              <h2 className="section-h2 section-h2--onDark">Assurance without access to everything.</h2>
              <p>
                Auditors are approved by the workspace owner, then granted access record by record. An auditor wallet
                only ever sees the payroll runs and invoices explicitly shared with it.
              </p>
              <Button variant="light" size="md" icon="shieldCheck" onClick={onConnect}>
                Connect as an auditor
              </Button>
            </div>
            <ol className="auditor-band__steps">
              <li>
                <span>1</span>
                <div>
                  <strong>Owner approves the auditor wallet</strong>
                  <p>Recorded on-chain in VeyroComplianceACL and in the audit log.</p>
                </div>
              </li>
              <li>
                <span>2</span>
                <div>
                  <strong>Records are granted one at a time</strong>
                  <p>A run or an invoice — never the whole ledger by default.</p>
                </div>
              </li>
              <li>
                <span>3</span>
                <div>
                  <strong>Employees &amp; vendors disclose directly</strong>
                  <p>Time-boxed grants, revocable by the grantor, capped at 365 days.</p>
                </div>
              </li>
            </ol>
          </div>
        </section>

        {/* -------------------------------------------------------------------- CTA */}
        <section className="landing-cta">
          <div className="landing-cta__card">
            <div>
              <p className="eyebrow">Ready when you are</p>
              <h2 className="section-h2">Run payroll without publishing it.</h2>
              <p className="section-lead">
                Connect a wallet, create your workspace and add your approver, employees, vendors and auditor in
                minutes. Live on BNB Smart Chain Testnet.
              </p>
            </div>
            <div className="landing-cta__actions">
              <Button variant="primary" size="lg" icon="wallet" onClick={onConnect}>
                Connect wallet
              </Button>
              <span className="landing-cta__hint">
                <Icon name="shieldCheck" size={14} /> Free signature to sign in · no seed phrase
              </span>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-foot">
        <div className="landing-foot__inner">
          <div className="landing-foot__brand">
            <Logo size={26} />
            <p>Confidential payroll &amp; compliant B2B payments for African businesses.</p>
          </div>
          <div className="landing-foot__meta">
            <span>BNB Smart Chain Testnet · Chain 97</span>
            <span>Built on Zama FHEVM &amp; ERC-7984</span>
            <span>© {new Date().getFullYear()} Veyro</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
