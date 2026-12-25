import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { Icon, type IconName } from "./Icon";
import { addressUrl, roleLabel, txUrl } from "../lib/format";
import { APP_CONFIG } from "../lib/config";

// ---------------------------------------------------------------------------
// Clipboard helpers
// ---------------------------------------------------------------------------

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path (e.g. insecure context or denied permission).
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  text,
  label = "Copy",
  className = "",
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={`copy-btn ${copied ? "is-copied" : ""} ${className}`.trim()}
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void copyText(text).then((ok) => {
          if (!ok) return;
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      <Icon name={copied ? "check" : "copy"} size={13} />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Brand
// ---------------------------------------------------------------------------

export function Logo({
  variant = "onLight",
  showWordmark = true,
  size = 30,
}: {
  variant?: "onLight" | "onDark";
  showWordmark?: boolean;
  size?: number;
}) {
  return (
    <span className={`logo logo--${variant}`}>
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
        <rect width="40" height="40" rx="11" fill={variant === "onDark" ? "#0B6B53" : "#0E1B2A"} />
        <path
          d="M10.5 12h5.6l3.9 11.6L23.9 12h5.6L23 28.5h-6L10.5 12Z"
          fill={variant === "onDark" ? "#F6F3EC" : "#DCEFE7"}
        />
        <path
          d="M20 24.8h9.2"
          stroke={variant === "onDark" ? "#8FD6BD" : "#0B6B53"}
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </svg>
      {showWordmark && <span className="logo__word">veyro</span>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Pills, statuses, hashes
// ---------------------------------------------------------------------------

export type Tone = "neutral" | "amber" | "emerald" | "navy" | "red" | "mint";

export function statusTone(status: string): Tone {
  switch (status) {
    case "EXECUTED":
    case "PAID":
    case "APPROVED":
    case "ACTIVE":
    case "VERIFIED":
    case "SENT":
    case "CONFIRMED":
      return "emerald";
    case "CERTIFIED":
      return "navy";
    case "PENDING":
    case "PENDING_APPROVAL":
    case "PENDING_BUDGET_CHECK":
    case "AWAITING_APPROVAL":
    case "INVITED":
    case "UNVERIFIED":
      return "amber";
    case "REJECTED":
    case "CANCELLED":
    case "REVOKED":
    case "SUSPENDED":
    case "INACTIVE":
    case "TERMINATED":
    case "FAILED":
      return "red";
    case "DRAFT":
      return "neutral";
    default:
      return "neutral";
  }
}

function pillLabel(status: string): string {
  return status
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function StatusPill({
  status,
  label,
  tone,
  dot = false,
  icon,
}: {
  status: string;
  label?: string;
  tone?: Tone;
  dot?: boolean;
  icon?: IconName;
}) {
  return (
    <span className={`pill pill--${tone ?? statusTone(status)}`}>
      {dot && <span className="pill__dot" aria-hidden="true" />}
      {icon && <Icon name={icon} size={12} />}
      {label ?? pillLabel(status)}
    </span>
  );
}

export function RolePill({ role }: { role: string }) {
  const tone: Tone =
    role === "OWNER" ? "navy" : role === "APPROVER" ? "amber" : role === "OPS_ADMIN" ? "emerald" : "mint";
  return <span className={`pill pill--${tone} pill--caps`}>{roleLabel(role)}</span>;
}

export function EncryptedValue({
  value,
  full = false,
  copyable = true,
  title,
}: {
  value: string | null | undefined;
  full?: boolean;
  copyable?: boolean;
  title?: string;
}) {
  if (!value) return <span className="muted">—</span>;
  return (
    <span className="enc-pill" title={title ?? value}>
      <Icon name="lock" size={12} />
      <span className="enc-pill__text">{full ? value : `${value.slice(0, 6)}…${value.slice(-4)}`}</span>
      {copyable && <CopyButton text={value} label="Copy ciphertext handle" className="copy-btn--bare" />}
    </span>
  );
}

export function TxLink({ hash, label }: { hash: string | null | undefined; label?: string }) {
  if (!hash) return <span className="muted">—</span>;
  const valid = /^0x[0-9a-fA-F]{64}$/.test(hash);
  if (!valid) return <span className="mono">{hash}</span>;
  return (
    <a className="hash-link mono" href={txUrl(hash)} target="_blank" rel="noreferrer" title={hash}>
      {label ?? `${hash.slice(0, 10)}…${hash.slice(-4)}`}
      <Icon name="externalLink" size={12} />
    </a>
  );
}

export function AddrLink({ address, label }: { address: string | null | undefined; label?: string }) {
  if (!address) return <span className="muted">—</span>;
  return (
    <a className="hash-link mono" href={addressUrl(address)} target="_blank" rel="noreferrer" title={address}>
      {label ?? `${address.slice(0, 6)}…${address.slice(-4)}`}
      <Icon name="externalLink" size={12} />
    </a>
  );
}

export function NetworkPill({ compact = false }: { compact?: boolean }) {
  return (
    <span className="network-pill" title={`${APP_CONFIG.networkName} · chain ${APP_CONFIG.chainId}`}>
      <span className="network-pill__dot" aria-hidden="true" />
      {compact ? `Chain ${APP_CONFIG.chainId}` : `${APP_CONFIG.networkShort} · ${APP_CONFIG.chainId}`}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Layout helpers
// ---------------------------------------------------------------------------

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head__main">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="section-head">
      <div>
        <h2 className="section-title">{title}</h2>
        {subtitle && <p className="section-sub">{subtitle}</p>}
      </div>
      {action && <div className="section-action">{action}</div>}
    </div>
  );
}

export function EmptyState({
  icon = "inbox",
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty__icon" aria-hidden="true">
        <Icon name={icon} size={22} />
      </div>
      <h3 className="empty__title">{title}</h3>
      {description && <p className="empty__desc">{description}</p>}
      {action && <div className="empty__action">{action}</div>}
    </div>
  );
}

export function AlertBanner({
  tone = "info",
  children,
  icon,
}: {
  tone?: "info" | "amber" | "emerald" | "red";
  children: ReactNode;
  icon?: IconName;
}) {
  const fallback: IconName =
    tone === "amber" ? "alertTriangle" : tone === "emerald" ? "checkCircle" : tone === "red" ? "alertTriangle" : "info";
  return (
    <div className={`banner banner--${tone}`} role={tone === "red" ? "alert" : undefined}>
      <Icon name={icon ?? fallback} size={17} />
      <div className="banner__body">{children}</div>
    </div>
  );
}

export function FormError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <div className="form-error" role="alert">
      <Icon name="alertTriangle" size={15} />
      <span>{message}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Loading & error states
// ---------------------------------------------------------------------------

export function Spinner({ size = 18, label }: { size?: number; label?: string }) {
  return (
    <span className="spinner-wrap" role={label ? "status" : undefined}>
      <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />
      {label && <span className="spinner-label">{label}</span>}
    </span>
  );
}

export function LoadingBlock({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="loading-block" role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-block" role="alert">
      <Icon name="alertTriangle" size={18} />
      <div className="error-block__text">
        <strong>Couldn’t load this section</strong>
        <p>{message}</p>
      </div>
      {onRetry && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
          <Icon name="refresh" size={14} />
          Retry
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stats, progress, tabs
// ---------------------------------------------------------------------------

export function StatCard({
  label,
  value,
  caption,
  icon,
  tone = "default",
  children,
}: {
  label: string;
  value: ReactNode;
  caption?: ReactNode;
  icon?: IconName;
  tone?: "default" | "amber" | "emerald" | "navy";
  children?: ReactNode;
}) {
  return (
    <article className={`stat-card stat-card--${tone}`}>
      <div className="stat-card__top">
        <span className="stat-card__label">{label}</span>
        {icon && (
          <span className="stat-card__icon" aria-hidden="true">
            <Icon name={icon} size={17} />
          </span>
        )}
      </div>
      <div className="stat-card__value">{value}</div>
      {caption && <div className="stat-card__caption">{caption}</div>}
      {children}
    </article>
  );
}

export function ProgressRing({
  done,
  total,
  size = 62,
  stroke = 6,
  label,
}: {
  done: number;
  total: number;
  size?: number;
  stroke?: number;
  label?: string;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const ratio = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
  const offset = circumference * (1 - ratio);
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={label ?? `${done} of ${total} complete`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#E7E0D3" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#0B6B53"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="ring__label">
        {done}
        <span>/{total}</span>
      </span>
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: string; label: string; count?: number }>;
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          className={`tab ${active === tab.id ? "is-active" : ""}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {tab.count !== undefined && <span className="tab__count">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<{ value: string; label: string; hint?: string }>;
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={`segmented__btn ${value === option.value ? "is-active" : ""}`}
          onClick={() => onChange(option.value)}
          title={option.hint}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Form primitives
// ---------------------------------------------------------------------------

export function FormField({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
  className = "",
}: {
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`field ${className}`.trim()}>
      <label className="field__label" htmlFor={htmlFor}>
        {label}
        {required && <span className="field__req" aria-hidden="true"> *</span>}
      </label>
      {children}
      {error ? (
        <p className="field__error" role="alert">
          {error}
        </p>
      ) : (
        hint && <p className="field__hint">{hint}</p>
      )}
    </div>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const { className = "", invalid, ...rest } = props;
  return <input className={`input ${invalid ? "is-invalid" : ""} ${className}`.trim()} {...rest} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  const { className = "", invalid, children, ...rest } = props;
  return (
    <select className={`input select ${invalid ? "is-invalid" : ""} ${className}`.trim()} {...rest}>
      {children}
    </select>
  );
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { className = "", ...rest } = props;
  return <textarea className={`input textarea ${className}`.trim()} {...rest} />;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  children,
  className = "",
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "dark" | "light";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  icon?: IconName;
}) {
  return (
    <button
      type="button"
      className={`btn btn--${variant} btn--${size} ${className}`.trim()}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <span className="spinner spinner--btn" aria-hidden="true" /> : icon ? <Icon name={icon} size={size === "sm" ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

/** Accessible label id helper for dialog titles. */
export function useAutoId(prefix: string): string {
  const id = useId();
  return `${prefix}-${id}`;
}
