import { APP_CONFIG } from "./config";

export function shortAddress(address: string | null | undefined, lead = 6, tail = 4): string {
  if (!address) return "—";
  if (address.length <= lead + tail + 1) return address;
  return `${address.slice(0, lead)}…${address.slice(-tail)}`;
}

/** Turns 0x + 64 hex chars into a compact display handle. */
export function shortHandle(handle: string | null | undefined): string {
  if (!handle) return "—";
  if (handle.length < 18) return handle;
  return `${handle.slice(0, 6)}…${handle.slice(-4)}`;
}

export function monogram(name: string | null | undefined): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "V";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  // Date-only strings (YYYY-MM-DD) are rendered as calendar dates without timezone drift.
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(dateOnly ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function timeAgo(value: string | null | undefined): string {
  if (!value) return "—";
  const ms = Date.now() - new Date(value).getTime();
  if (Number.isNaN(ms)) return "—";
  if (ms < 0) return "in the future";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(value);
}

export function periodLabel(start: string | null | undefined, end: string | null | undefined): string {
  if (!start && !end) return "No period set";
  if (start && end) {
    const s = new Date(`${start}T00:00:00`);
    const e = new Date(`${end}T00:00:00`);
    if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime())) {
      const sameMonth = s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth();
      const startStr = s.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
      const endStr = sameMonth
        ? e.toLocaleDateString("en-GB", { day: "2-digit" })
        : e.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
      return `${startStr} – ${endStr} ${e.getFullYear()}`;
    }
  }
  return `${formatDate(start)} – ${formatDate(end)}`;
}

export function titleCase(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function roleLabel(role: string): string {
  switch (role) {
    case "OWNER":
      return "Owner";
    case "APPROVER":
      return "Approver";
    case "OPS_ADMIN":
      return "Ops admin";
    case "WORKER":
      return "Employee";
    case "VENDOR":
      return "Vendor";
    case "AUDITOR":
      return "Auditor";
    default:
      return titleCase(role);
  }
}

export function formatBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2)}%`;
}

/** Converts a percent input like "7.5" into integer basis points (750). */
export function percentToBps(percent: string): number | null {
  const n = Number(percent);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  const bps = Math.round(n * 100);
  if (Math.abs(n * 100 - bps) > 1e-6) return null;
  return bps;
}

export function bpsToPercentInput(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? String(pct) : String(pct);
}

const WEI_UNITS = ["wei", "kwei", "mwei", "gwei", "szabo", "finney", "ether"];
export function formatWei(wei: string | null | undefined, maxDecimals = 4): string {
  if (wei === null || wei === undefined) return "—";
  try {
    let value = BigInt(wei);
    let unit = 0;
    // Keep at most `maxDecimals` significant decimals by choosing the largest unit with value >= 1e-3.
    while (unit < WEI_UNITS.length - 1) {
      const next = value / 1000n;
      if (next === 0n) break;
      value = next;
      unit += 1;
    }
    if (unit === 0) return `${value.toString()} wei`;
    const divisor = 10n ** 18n;
    const base = BigInt(wei);
    const whole = base / divisor;
    const frac = base % divisor;
    const fracStr = frac.toString().padStart(18, "0").slice(0, maxDecimals).replace(/0+$/, "");
    const symbol = unit >= 6 ? "tBNB" : WEI_UNITS[unit];
    return `${whole.toString()}${fracStr ? `.${fracStr}` : ""} ${symbol}`;
  } catch {
    return wei;
  }
}

export function formatTbnb(wei: string | null | undefined, maxDecimals = 4): string {
  if (wei === null || wei === undefined) return "—";
  try {
    const base = BigInt(wei);
    const divisor = 10n ** 18n;
    const whole = base / divisor;
    const frac = base % divisor;
    const fracStr = frac.toString().padStart(18, "0").slice(0, maxDecimals).replace(/0+$/, "");
    return `${whole.toString()}${fracStr ? `.${fracStr}` : ""} tBNB`;
  } catch {
    return wei;
  }
}

export function isTxHash(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value);
}

export function txUrl(hash: string): string {
  return `${APP_CONFIG.explorerUrl}/tx/${hash}`;
}

export function addressUrl(address: string): string {
  return `${APP_CONFIG.explorerUrl}/address/${address}`;
}

export function isAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}

export function lower(value: string): string {
  return value.trim().toLowerCase();
}

export function initials(name: string | null | undefined): string {
  return monogram(name);
}

export function firstName(displayName: string | null | undefined): string | null {
  if (!displayName) return null;
  return displayName.trim().split(/\s+/)[0] ?? null;
}

/** Lifecycle state of a selective disclosure grant. */
export function disclosureStatus(disclosure: {
  revokedAt: string | null;
  expiresAt: string;
}): { label: string; tone: "emerald" | "red" | "neutral"; active: boolean } {
  if (disclosure.revokedAt) return { label: "Revoked", tone: "red", active: false };
  const expires = new Date(disclosure.expiresAt).getTime();
  if (!Number.isNaN(expires) && expires <= Date.now()) return { label: "Expired", tone: "neutral", active: false };
  return { label: "Active", tone: "emerald", active: true };
}
