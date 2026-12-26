import { formatUnits, getAddress, isAddress, parseUnits, type Address, type Hex } from "viem";

export const DECIMALS = 6;
export const MAX_PEOPLE = 12;
const MAX_UINT64 = 2n ** 64n - 1n;
const BPS = 10_000n;

export type Draft = { wallet: string; gross: string; rate: string };
export type Person = { wallet: Address; gross: bigint; taxBps: number };
export type DraftErrors = Partial<Record<keyof Draft, string>>;

export const shorten = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;

export function formatAmount(units: bigint) {
  const [whole = "0", fraction = ""] = formatUnits(units, DECIMALS).split(".");
  return `${whole.replace(/\B(?=(\d{3})+$)/g, ",")}.${fraction.padEnd(2, "0")}`;
}

export const formatRate = (bps: number) => `${bps / 100}%`;

/** Accepts "1200", "1,200.50". Returns null when it is not a positive amount the contract can hold. */
export function parseAmount(input: string): bigint | null {
  const text = input.trim();
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,6})?$/.test(text)) return null;
  const units = parseUnits(text.replaceAll(",", ""), DECIMALS);
  // The contract multiplies gross by the rate inside a 64-bit number, so the product must fit too.
  return units > 0n && units * BPS <= MAX_UINT64 ? units : null;
}

export function parseRate(input: string): number | null {
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(input.trim())) return null;
  const bps = Math.round(Number(input) * 100);
  return bps <= 10_000 ? bps : null;
}

/** Accepts a full address. Mixed case must match its checksum, so a typo is caught before money moves. */
export function parseWallet(input: string): Address | null {
  const text = input.trim();
  return isAddress(text) ? getAddress(text) : null;
}

export const taxOf = (gross: bigint, bps: number) => (gross * BigInt(bps)) / BPS;

export function checkDraft(rows: Draft[]): { people: Person[]; errors: DraftErrors[] } {
  const seen = new Set<string>();
  const people: Person[] = [];
  const errors = rows.map((row) => {
    const error: DraftErrors = {};
    const wallet = parseWallet(row.wallet);
    const gross = parseAmount(row.gross);
    const taxBps = parseRate(row.rate);
    if (!wallet) error.wallet = row.wallet.trim().length === 42 ? "Check this address for a typo" : "Enter a wallet address";
    else if (seen.has(wallet)) error.wallet = "This wallet is already in the run";
    else seen.add(wallet);
    if (gross === null) error.gross = "Enter an amount";
    if (taxBps === null) error.rate = "Enter 0 to 100";
    if (gross !== null && taxBps !== null && wallet && !error.wallet) people.push({ wallet, gross, taxBps });
    return error;
  });
  return { people, errors };
}

/** Checks that each decrypted payslip adds up: gross equals net plus tax, at the stated rate. */
export function checkMath(slips: { gross: bigint; tax: bigint; net: bigint; taxBps: number }[]) {
  return slips.filter((s) => s.gross === s.net + s.tax && s.tax === taxOf(s.gross, s.taxBps)).length;
}

/** Whether the owner has confirmed a payroll or a bill. "none" when there is no record of it, or the reader may not see one. */
export type Review = "none" | "draft" | "confirmed";
/** The step between creating something and paying it. */
export const reviewStep = (review: Review) => (review === "none" ? [] : [{ name: review === "confirmed" ? "Confirmed" : "Awaiting confirmation", done: review === "confirmed" }]);

export const RUN = { NONE: 0, CREATED: 1, CERTIFIED: 2, EXECUTED: 3, CANCELLED: 4 } as const;
export type RunState = { status: number; budgetCheckRequested: boolean; budgetCertified: boolean; budgetPassed: boolean };

/** How far a run has got. "Payment sent", not "Paid": the token does not report a short payment. */
export function runSteps(run: RunState, review: Review = "none"): { name: string; done: boolean }[] {
  if (run.status === RUN.CANCELLED) return [{ name: "Created", done: true }, { name: "Cancelled", done: true }];
  const inBudget = run.budgetCertified && run.budgetPassed;
  const sent = run.status === RUN.EXECUTED;
  return [
    { name: "Created", done: true },
    ...reviewStep(review),
    { name: inBudget ? "Under cap" : run.budgetCertified ? "Over cap" : run.budgetCheckRequested ? "Checking budget" : "Budget check", done: inBudget },
    { name: sent ? "Payment sent" : "Payment", done: sent },
  ];
}

/** One phrase for a list row: where the run stands now. */
export function runStatus(run: RunState, review: Review = "none") {
  if (run.status === RUN.CERTIFIED && review !== "draft") return "Ready to pay";
  const steps = runSteps(run, review);
  return run.status === RUN.CREATED || run.status === RUN.CERTIFIED ? steps.find((step) => !step.done)!.name : steps[steps.length - 1]!.name;
}

/** Orange waits for a person, blue is ready to go on, green is done, red is a problem, sand is closed or not started. */
export type Tone = "orange" | "blue" | "green" | "red" | "sand";
const tones: Record<string, Tone> = { "Payment sent": "green", "Over cap": "red", "Overdue": "red", "Awaiting confirmation": "orange", "Pending claim": "orange", "Awaiting payment": "blue", "Claimed": "green", "Budget check": "blue", "Checking budget": "blue", "Ready to pay": "blue" };
export const toneOf = (status: string): Tone => tones[status] ?? "sand";

export function newRunId(): Hex {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
