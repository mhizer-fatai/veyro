import { Banknote, CircleUserRound, Menu, Plus, ReceiptText, ShieldCheck, UserCog, Users, Vault, X, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useConnection } from "wagmi";
import { hasServer } from "../lib/api";
import { useCompany } from "../lib/company";
import { RUN, shorten } from "../lib/payroll";
import { useCompanyRole, useRuns, useRunStates } from "../lib/runs";
import { buttonLook, Step, WalletMark } from "./index";
import { useGo } from "./motion";

/** From top to bottom, so a page can come in from the side it stands on. A run belongs to Payroll. */
const order = ["/app/new", "/app", "/app/payslips", "/app/auditors", "/app/people", "/app/team", "/app/funds", "/app/account"];
const placeOf = (path: string) => order.indexOf(path.startsWith("/app/run/") ? "/app" : path);

/** The page on screen, without a slash at the end. */
const usePath = () => useLocation().pathname.replace(/\/$/, "");

/** How to open a page from here. The payroll list and a run share a card, so one turns into the other. */
function useOpen() {
  const pathname = usePath();
  const { link } = useGo();
  return (to: string) => {
    if (to === pathname) return undefined;
    const way = placeOf(to) - placeOf(pathname);
    return link(to, way === 0 ? "match" : way > 0 ? "next" : "back");
  };
}

function Item({ to, icon: Icon, children, end }: { to: string; icon: LucideIcon; children: ReactNode; end?: ReactNode }) {
  const pathname = usePath();
  const open = useOpen();
  return (
    <Link to={to} onClick={open(to)} aria-current={pathname === to ? "page" : undefined} className="side-item">
      <Icon className="size-4.5 shrink-0" strokeWidth={1.75} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{children}</span>{end}
    </Link>
  );
}

/** The newest runs, hanging from Payroll. A tick means it is paid. */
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
function Panel({ close }: { close?: ReactNode }) {
  const { address } = useConnection();
  const { isOwner } = useCompanyRole(address);
  const { company } = useCompany();
  const { data: runs } = useRuns();
  const pathname = usePath();
  const open = useOpen();
  return (
    <>
      <div className="side-top"><Link to="/" aria-label="Veyro website" className="side-logo"><img src="/logo.svg" alt="Veyro" className="h-7" /></Link>{close}</div>
      <Link to="/app/new" onClick={open("/app/new")} aria-current={pathname === "/app/new" ? "page" : undefined} className={`${buttonLook()} side-new`}><Plus aria-hidden="true" />New payroll</Link>
      <div className="side-list">
        <ul>
          <li><Item to="/app" icon={Banknote} end={!!runs?.length && <span className="num text-muted">{runs.length}</span>}>Payroll</Item><Recent /></li>
          <li><Item to="/app/payslips" icon={ReceiptText}>Payslips</Item></li>
          <li><Item to="/app/auditors" icon={ShieldCheck}>Auditors</Item></li>
        </ul>
        {(isOwner || company) && (hasServer || isOwner) && (
          <>
            <h2 className="side-head">{company?.name ?? "Company"}</h2>
            <ul>
              {hasServer && <li><Item to="/app/people" icon={Users}>People</Item></li>}
              {hasServer && <li><Item to="/app/team" icon={UserCog}>Team</Item></li>}
              {isOwner && <li><Item to="/app/funds" icon={Vault}>Payroll funds</Item></li>}
            </ul>
          </>
        )}
      </div>
      <Link to="/app/account" onClick={open("/app/account")} aria-current={pathname === "/app/account" ? "page" : undefined} className="side-item side-account">
        {address ? <WalletMark address={address} className="size-9" /> : <CircleUserRound className="size-9 shrink-0" strokeWidth={1.25} aria-hidden="true" />}
        <span className="min-w-0"><span className="block font-semibold text-ink">Account</span><span className="block text-muted">{address ? shorten(address) : "No wallet connected"}</span></span>
      </Link>
    </>
  );
}

/** The app's navigation. On a desktop it stands beside the page. On a phone or tablet a button on top opens it. */
export function SideNav() {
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
      <nav className="side" aria-label="Main"><Panel /></nav>
      <header className="bar">
        <button type="button" onClick={() => drawer.current?.showModal()} aria-label="Menu" aria-haspopup="dialog" className="bar-button -ml-2.5"><Menu aria-hidden="true" /></button>
        <Link to="/" aria-label="Veyro website" className="py-2 pl-4"><img src="/logo.svg" alt="Veyro" className="h-7" /></Link>
      </header>
      <dialog ref={drawer} className="drawer" aria-label="Menu" onClick={(e) => {
        const link = (e.target as Element).closest("a");
        if (e.target === e.currentTarget || link?.pathname === pathname) close(); // beside the panel, or the page already open
      }}>
        <nav className="side" aria-label="Main"><Panel close={<button type="button" onClick={close} aria-label="Close menu" className="bar-button"><X aria-hidden="true" /></button>} /></nav>
      </dialog>
    </>
  );
}
