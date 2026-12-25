import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { useLoad, navigate } from "../lib/hooks";
import { addressUrl, monogram, roleLabel, shortAddress } from "../lib/format";
import { useSession } from "../state/SessionContext";
import type { OrgRole } from "../lib/types";
import { Icon, type IconName } from "./Icon";
import { CopyButton, Logo, NetworkPill, RolePill } from "./ui";

export const ADMIN_ROLES: OrgRole[] = ["OWNER", "APPROVER", "OPS_ADMIN"];

export function isAdminRole(role: string): boolean {
  return role === "OWNER" || role === "APPROVER" || role === "OPS_ADMIN";
}

export function homeForRole(role: string): string {
  switch (role) {
    case "OWNER":
    case "APPROVER":
    case "OPS_ADMIN":
      return "/dashboard";
    case "WORKER":
      return "/me";
    case "VENDOR":
      return "/my-invoices";
    case "AUDITOR":
      return "/auditor";
    default:
      return "/dashboard";
  }
}

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  badge?: "approvals";
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

function navForRole(role: string): NavGroup[] {
  switch (role) {
    case "OWNER":
    case "APPROVER":
    case "OPS_ADMIN":
      return [
        { label: "Overview", items: [{ to: "/dashboard", label: "Command center", icon: "grid" }] },
        {
          label: "Money movement",
          items: [
            { to: "/payroll", label: "Payroll runs", icon: "clipboard" },
            { to: "/invoices", label: "Invoices", icon: "receipt" },
            { to: "/approvals", label: "Approvals", icon: "inbox", badge: "approvals" },
          ],
        },
        {
          label: "People",
          items: [
            { to: "/employees", label: "Employees", icon: "user" },
            { to: "/vendors", label: "Vendors", icon: "building" },
            { to: "/team", label: "Team & roles", icon: "users" },
          ],
        },
        {
          label: "Controls",
          items: [
            { to: "/compliance", label: "Compliance", icon: "shieldCheck" },
            { to: "/audit", label: "Audit log", icon: "fileText" },
            { to: "/gas", label: "Gas station", icon: "fuel" },
            { to: "/settings", label: "Settings", icon: "settings" },
          ],
        },
      ];
    case "WORKER":
      return [
        {
          label: "Self-service",
          items: [
            { to: "/me", label: "My payslips", icon: "wallet" },
            { to: "/me/disclosures", label: "My disclosures", icon: "eye" },
          ],
        },
      ];
    case "VENDOR":
      return [
        {
          label: "Vendor portal",
          items: [
            { to: "/my-invoices", label: "My invoices", icon: "receipt" },
            { to: "/me/disclosures", label: "My disclosures", icon: "eye" },
          ],
        },
      ];
    case "AUDITOR":
      return [
        {
          label: "Assurance",
          items: [{ to: "/auditor", label: "Auditor console", icon: "shieldCheck" }],
        },
      ];
    default:
      return [];
  }
}

function titleForPath(role: string, path: string): string {
  const groups = navForRole(role);
  const items = groups.flatMap((group) => group.items);
  const exact = items.find((item) => item.to === path);
  if (exact) return exact.label;
  const prefix = items.find((item) => item.to !== "/" && path.startsWith(`${item.to}/`));
  if (prefix) {
    if (prefix.to === "/payroll") return "Payroll run";
    if (prefix.to === "/invoices") return "Invoice";
    return prefix.label;
  }
  return "Workspace";
}

export function AppShell({ path, role, children }: { path: string; role: OrgRole; children: ReactNode }) {
  const { currentOrg, orgs, user, session, selectOrg, signOut } = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => navForRole(role), [role]);
  const admin = isAdminRole(role);

  const pending = useLoad(
    () => api.approvals.list(currentOrg!.id, { status: "PENDING", limit: 1 }),
    [currentOrg?.id, path],
    admin && Boolean(currentOrg),
  );
  const pendingTotal = pending.data?.total ?? 0;

  useEffect(() => {
    setMenuOpen(false);
  }, [path]);

  useEffect(() => {
    if (!switcherOpen) return;
    const onDown = (event: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) setSwitcherOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSwitcherOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [switcherOpen]);

  if (!currentOrg) return null;

  const isActive = (to: string) =>
    to === "/me" || to === "/my-invoices" || to === "/dashboard" || to === "/auditor"
      ? path === to
      : path === to || path.startsWith(`${to}/`);

  const walletLabel = session?.walletKind === "local" ? "Local test wallet" : "Browser wallet";

  const sidebar = (
    <aside className={`sidebar ${menuOpen ? "is-open" : ""}`} aria-label="Workspace navigation">
      <div className="sidebar__top">
        <a className="sidebar__brand" href="#/" aria-label="Veyro home">
          <Logo variant="onDark" size={30} />
        </a>

        <div className="switcher" ref={switcherRef}>
          <button
            type="button"
            className="switcher__button"
            onClick={() => setSwitcherOpen((value) => !value)}
            aria-haspopup="listbox"
            aria-expanded={switcherOpen}
          >
            <span className="org-tile" aria-hidden="true">
              {monogram(currentOrg.name)}
            </span>
            <span className="switcher__text">
              <span className="switcher__name">{currentOrg.name}</span>
              <span className="switcher__meta">
                {currentOrg.countryCode} · {roleLabel(role)}
              </span>
            </span>
            <Icon name="chevronDown" size={15} />
          </button>
          {switcherOpen && (
            <div className="switcher__menu" role="listbox" aria-label="Your workspaces">
              <p className="switcher__label">Your workspaces</p>
              {orgs.map((org) => (
                <button
                  key={org.id}
                  type="button"
                  role="option"
                  aria-selected={org.id === currentOrg.id}
                  className={`switcher__item ${org.id === currentOrg.id ? "is-active" : ""}`}
                  onClick={() => {
                    setSwitcherOpen(false);
                    if (org.id !== currentOrg.id) {
                      selectOrg(org.id);
                      navigate(homeForRole(org.role));
                    }
                  }}
                >
                  <span className="org-tile org-tile--sm" aria-hidden="true">
                    {monogram(org.name)}
                  </span>
                  <span className="switcher__item-text">
                    <span className="switcher__name">{org.name}</span>
                    <span className="switcher__meta">{roleLabel(org.role)}</span>
                  </span>
                  {org.id === currentOrg.id && <Icon name="check" size={15} />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <nav className="sidebar__nav">
        {groups.map((group) => (
          <div className="nav-group" key={group.label}>
            <p className="nav-group__label">{group.label}</p>
            <ul className="nav-list">
              {group.items.map((item) => (
                <li key={item.to}>
                  <a
                    href={`#${item.to}`}
                    className={`nav-item ${isActive(item.to) ? "is-active" : ""}`}
                    aria-current={isActive(item.to) ? "page" : undefined}
                  >
                    <Icon name={item.icon} size={17} />
                    <span className="nav-item__label">{item.label}</span>
                    {item.badge === "approvals" && pendingTotal > 0 && (
                      <span className="nav-badge" aria-label={`${pendingTotal} pending`}>
                        {pendingTotal}
                      </span>
                    )}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}

        <div className="sidebar__privacy">
          <span className="sidebar__privacy-icon" aria-hidden="true">
            <Icon name="lock" size={15} />
          </span>
          <div>
            <strong>Encrypted by default</strong>
            <p>Amounts are FHE ciphertexts. Counterparties, approvals and audit trails stay visible.</p>
          </div>
        </div>
      </nav>

      <div className="sidebar__foot">
        <div className="wallet-card">
          <div className="wallet-card__row">
            <span className="wallet-card__icon" aria-hidden="true">
              <Icon name="wallet" size={16} />
            </span>
            <div className="wallet-card__text">
              <span className="wallet-card__kind">{walletLabel}</span>
              <a
                className="wallet-card__addr mono"
                href={addressUrl(user?.walletAddress ?? "")}
                target="_blank"
                rel="noreferrer"
                title={user?.walletAddress}
              >
                {shortAddress(user?.walletAddress, 6, 4)}
                <Icon name="externalLink" size={11} />
              </a>
            </div>
            {user?.walletAddress && <CopyButton text={user.walletAddress} label="Copy wallet address" />}
          </div>
          <button type="button" className="sidebar__signout" onClick={() => signOut()}>
            <Icon name="logout" size={15} />
            Sign out
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <div className="shell">
      {sidebar}
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} aria-hidden="true" />}

      <div className="shell__main">
        <header className="topbar">
          <div className="topbar__left">
            <button
              type="button"
              className="icon-btn topbar__menu"
              aria-label="Open navigation"
              onClick={() => setMenuOpen(true)}
            >
              <Icon name="menu" size={19} />
            </button>
            <div className="topbar__crumb">
              <span className="topbar__org">
                <span className="topbar__org-dot" aria-hidden="true" />
                {currentOrg.name}
              </span>
              <Icon name="chevronRight" size={13} />
              <span className="topbar__page">{titleForPath(role, path)}</span>
            </div>
          </div>
          <div className="topbar__right">
            <RolePill role={role} />
            <NetworkPill />
            <a className="topbar__addr mono" href="#/settings" title="Workspace settings">
              <span className="topbar__avatar" aria-hidden="true">
                {monogram(user?.displayName || user?.walletAddress?.slice(2, 4) || "V")}
              </span>
              <span className="topbar__addr-text">{shortAddress(user?.walletAddress, 6, 4)}</span>
            </a>
          </div>
        </header>

        <main className="content" id="main-content">
          {children}
        </main>

        <footer className="app-foot">
          <span>
            Veyro · <span className="mono">cUSDCMock</span> on {currentOrg.countryCode} workspace
          </span>
          <span>Confidential payroll &amp; B2B payments · BNB Smart Chain Testnet</span>
        </footer>
      </div>
    </div>
  );
}
