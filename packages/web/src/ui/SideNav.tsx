import { ArrowLeftRight, Banknote, ChevronRight, FileText, HandCoins, LayoutDashboard, Menu, ReceiptText, Settings2, Store, Users, Vault, X, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useConnection } from "wagmi";
import { useAccount, type Side } from "../lib/account";
import { RUN, shorten } from "../lib/payroll";
import { useCanPay, useRuns, useRunStates } from "../lib/runs";
import { Step, WalletMark } from "./index";
import { useGo } from "./motion";

/** From top to bottom, so a page can come in from the side it stands on. A payroll belongs to payroll, a bill to the bills. */
const pages = [["/app", "Dashboard"], ["/app/payroll", "Payroll"], ["/app/bills", "Bills"], ["/app/get-paid", "Get paid"], ["/app/funds", "Funds"], ["/app/employees", "Employees"], ["/app/suppliers", "Suppliers"], ["/app/settings", "Settings"]] as const;
const homeOf = (path: string) => (path === "/app/new" || path.startsWith("/app/run/") ? "/app/payroll" : path.startsWith("/app/bills/") ? "/app/bills" : path);
const placeOf = (path: string) => pages.findIndex(([to]) => to === homeOf(path));

/** The page on screen, without a slash at the end. */
const usePath = () => useLocation().pathname.replace(/\/$/, "");

/** How to open a page from here. Payroll and a run share a card, so one turns into the other. */
function useOpen() {
  const pathname = usePath();
  const { link } = useGo();
  return (to: string) => {
    if (to === pathname) return undefined;
    const way = placeOf(to) - placeOf(pathname);
    return link(to, way === 0 ? "match" : way > 0 ? "next" : "back");
  };
}

function Item({ to, icon: Icon, children }: { to: string; icon: LucideIcon; children: ReactNode }) {
  const pathname = usePath();
  const open = useOpen();
  const inside = to === "/app/payroll" ? pathname === "/app/new" : to !== "/app" && pathname.startsWith(`${to}/`); // a page that belongs to this one
  return (
    <Link to={to} onClick={open(to)} aria-current={pathname === to ? "page" : inside ? "true" : undefined} className="side-item">
      <Icon className="size-4.5 shrink-0" strokeWidth={1.75} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{children}</span>
    </Link>
  );
}

/** The newest runs, hanging from payroll. A tick means it is paid. */
function Recent() {
  const pathname = usePath();
  const open = useOpen();
  const { data } = useRuns();
  const runs = (data ?? []).slice(0, 3);
  const states = useRunStates(runs.map((run) => run.id));
  if (runs.length === 0) return null;
  return (
    <ul className="side-tree">
      {runs.map((run, i) => {
        const to = `/app/run/${run.id}`, paid = states?.[i]?.status === RUN.EXECUTED;
        return <li key={run.id}><Link to={to} onClick={open(to)} aria-current={pathname === to ? "page" : undefined} className="side-item"><span className="min-w-0 flex-1 truncate">{run.label}</span>{paid && <><Step done /><span className="sr-only">, paid</span></>}</Link></li>;
      })}
    </ul>
  );
}

/** The list itself: the same on every screen size. `close` puts a cross beside the logo. */
function Panel({ side, close }: { side: Side; close?: ReactNode }) {
  const { address } = useConnection();
  const { company, jobs } = useAccount();
  const pays = useCanPay(address);
  const business = side === "business";
  return (
    <>
      <div className="side-top"><Link to="/" aria-label="Veyro website" className="side-logo"><img src="/logo.svg" alt="Veyro" className="h-7" /></Link>{close}</div>
      {close && <p className="side-company">{business ? company?.name : jobs[0]?.fullName}</p>}
      <div className="side-list">
        {!business ? (
          <ul>
            <li><Item to="/app" icon={ReceiptText}>My payslips</Item></li>
            <li><Item to="/app/settings" icon={Settings2}>Settings</Item></li>
          </ul>
        ) : (
          <>
            {pays.payroll || pays.bills ? (
              <>
                <ul><li><Item to="/app" icon={LayoutDashboard}>Dashboard</Item></li></ul>
                <h2 className="side-head">Money</h2>
                <ul>
                  {pays.payroll && <li><Item to="/app/payroll" icon={Banknote}>Payroll</Item><Recent /></li>}
                  {pays.bills && <li><Item to="/app/bills" icon={FileText}>Bills</Item></li>}
                  <li><Item to="/app/get-paid" icon={HandCoins}>Get paid</Item></li>
                  <li><Item to="/app/funds" icon={Vault}>Funds</Item></li>
                </ul>
              </>
            ) : <ul><li><Item to="/app" icon={HandCoins}>Get paid</Item></li></ul>}
            <h2 className="side-head">Business</h2>
            <ul>
              <li><Item to="/app/employees" icon={Users}>Employees</Item></li>
              <li><Item to="/app/suppliers" icon={Store}>Suppliers</Item></li>
              <li><Item to="/app/settings" icon={Settings2}>Settings</Item></li>
            </ul>
          </>
        )}
      </div>
      <Switch side={side} />
    </>
  );
}

/** One wallet can run a business and be paid by another. This goes from one account to the other, or to where the other one starts. */
function Switch({ side }: { side: Side }) {
  const { address } = useConnection();
  const { company, jobs, has, want } = useAccount();
  const { go } = useGo();
  const other: Side = side === "business" ? "employee" : "business";
  const name = side === "business" ? company?.username : jobs[0]?.username;
  const change = () => {
    if (has[other]) want(other);
    go(has[other] ? "/app" : `/app/start?as=${other}`, "match");
  };
  return (
    <button type="button" onClick={change} className="side-item side-account">
      {address && <WalletMark address={address} className="size-9" />}
      <span className="min-w-0 flex-1 text-left"><span className="block truncate font-medium">{name ? `@${name}` : shorten(address ?? "")}</span><span className="block side-quiet whitespace-nowrap">Switch to {other === "business" ? "Business" : "Employee"}</span></span>
      <ArrowLeftRight className="size-4 shrink-0" aria-hidden="true" />
    </button>
  );
}

/** Above the page on a desktop: whose books these are, and where you are in them. */
function TopBar({ side }: { side: Side }) {
  const path = usePath();
  const { company, jobs } = useAccount();
  const { address } = useConnection();
  const pays = useCanPay(address);
  const home = side === "employee" ? "My payslips" : pays.payroll || pays.bills ? "Dashboard" : "Get paid";
  const page = homeOf(path) === "/app" || side === "employee" && path !== "/app/settings" ? home : pages[placeOf(path)]?.[1];
  return (
    <div className="top">
      <p className="flex min-w-0 items-center gap-1.5"><span className="truncate font-medium">{side === "business" ? company?.name : jobs[0]?.orgName}</span><ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" /><span className="text-muted">{page}</span></p>
      <p className="flex shrink-0 items-center gap-4 text-sm"><span className="text-muted">BNB testnet</span><span className="top-role">{side === "business" ? "Business" : "Employee"}</span></p>
    </div>
  );
}

/** The app's navigation. On a desktop it stands beside the page. On a phone or tablet a button on top opens it. */
export function SideNav({ side }: { side: Side }) {
  const { pathname } = useLocation();
  const drawer = useRef<HTMLDialogElement>(null);
  const close = () => drawer.current?.close();

  // Before the browser captures the new page, so the panel slides away while the page moves.
  useLayoutEffect(close, [pathname]);
  // A panel left open would lock the page once the window is wide enough for the one beside it.
  useEffect(() => {
    const wide = matchMedia("(min-width: 80rem)");
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, []);

  return (
    <>
      <nav className="side" aria-label="Main"><Panel side={side} /></nav>
      <TopBar side={side} />
      <header className="bar">
        <button type="button" onClick={() => drawer.current?.showModal()} aria-label="Menu" aria-haspopup="dialog" className="bar-button -ml-2.5"><Menu aria-hidden="true" /></button>
        <Link to="/" aria-label="Veyro website" className="py-2 pl-4"><img src="/logo.svg" alt="Veyro" className="h-7" /></Link>
      </header>
      <dialog ref={drawer} className="drawer" aria-label="Menu" onClick={(e) => {
        const link = (e.target as Element).closest("a, .side-account");
        if (e.target === e.currentTarget || (link instanceof HTMLAnchorElement ? link.pathname === pathname : link)) close(); // beside the panel, or the page already open
      }}>
        <nav className="side" aria-label="Main"><Panel side={side} close={<button type="button" onClick={close} aria-label="Close menu" className="bar-button"><X aria-hidden="true" /></button>} /></nav>
      </dialog>
    </>
  );
}
