import { useState, type CSSProperties } from "react";
import { Link } from "react-router";
import { getAddress } from "viem";
import { useConnection } from "wagmi";
import { roleNames, useInvoiceName, useInvoiceRecords, useLog, useNames, useRecords, useTeam } from "../lib/company";
import { joinNews, logNews, type News } from "../lib/dashboard";
import { shorten } from "../lib/payroll";
import { useChainNews, useInvoices, useRuns } from "../lib/runs";
import { Group, Page, Title } from "../ui";
import { linkLook } from "../ui/Access";
import { useGo } from "../ui/motion";
import { ReadError } from "./Runs";

/** Who did what. Steps on the chain come from the chain, the rest from the company's log. */
function useNews(all: boolean) {
  const { address } = useConnection();
  const chain = useChainNews();
  const { data: log } = useLog(all);
  const { data: records } = useRecords();
  const { data: bills } = useInvoiceRecords();
  const { data: runs } = useRuns();
  const { invoices } = useInvoices();
  const { data: team } = useTeam();
  const nameOf = useNames(), invoiceName = useInvoiceName();
  const itemName = (recordId: string) => {
    const record = [...(records?.values() ?? [])].find((one) => one.id === recordId);
    if (record) return runs?.find((run) => run.id.toLowerCase() === record.onchainRunId)?.label;
    const bill = [...(bills?.values() ?? [])].find((one) => one.id === recordId);
    const invoice = bill && invoices.find((one) => one.id.toLowerCase() === bill.onchainInvoiceId);
    return invoice && invoiceName(invoice);
  };
  /** A name, or a role that only one person has, or the address. */
  const label = (wallet: string) => {
    if (wallet.toLowerCase() === address?.toLowerCase()) return "You";
    const role = team?.find((m) => m.walletAddress.toLowerCase() === wallet.toLowerCase())?.role;
    return nameOf(wallet) ?? (role && team!.filter((m) => m.role === role).length === 1 ? roleNames[role] : undefined) ?? shorten(getAddress(wallet));
  };
  return joinNews(chain, logNews(log ?? [], itemName, nameOf)).map((item) => {
    const invoice = item.invoice && invoices.find((one) => one.id === item.invoice);
    return { ...item, who: item.who && label(item.who), text: item.text.replace("%", (_, at: number) => { const name = invoice ? invoiceName(invoice) : "Invoice"; return at ? name.replace(/^Invoice/, "invoice") : name; }) };
  });
}

const inks = { green: "var(--color-green)", blue: "var(--color-blue)", red: "var(--color-red)", orange: "var(--color-brand)", sand: "#c9c2ba" };

/** One line of news. The stroke has the color of what happened: see the tones in index.css. */
function Item({ item, time }: { item: News; time: string }) {
  return (
    <li className="flex items-baseline gap-1 border-t border-line py-2.5 leading-snug first:border-0">
      <i className="swatch" style={{ "--ink": inks[item.tone ?? "sand"] } as CSSProperties} aria-hidden="true" />
      <span className="min-w-0 flex-1 wrap-anywhere">{item.who && <span className="font-medium">{item.who} </span>}{item.text}</span>
      <time dateTime={new Date(item.at).toISOString()} className="num shrink-0 pl-2 text-sm text-muted">{time}</time>
    </li>
  );
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const longDay = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const isToday = (at: number) => longDay.format(at) === longDay.format(Date.now());

/** The latest news, on the dashboard. */
export function RecentActivity() {
  const news = useNews(false).slice(0, 5);
  const { link } = useGo();
  if (news.length === 0) return null;
  return (
    <Group className="order-1" title="Activity" action={<Link to="/app/activity" onClick={link("/app/activity", "next")} className={`text-[0.9375rem] ${linkLook}`}>See all</Link>}>
      <ul>{news.map((item) => <Item key={item.key} item={item} time={(isToday(item.at) ? clock : shortDay).format(item.at)} />)}</ul>
    </Group>
  );
}

const PAGE = 40;
export function Activity() {
  const news = useNews(true);
  const chain = useRuns(), log = useLog(true);
  const [count, setCount] = useState(PAGE);
  const failed = chain.error ? chain : log.error ? log : null;
  const days = new Map<string, typeof news>();
  for (const item of news.slice(0, count)) {
    const name = longDay.format(item.at);
    days.set(name, [...(days.get(name) ?? []), item]);
  }
  return (
    <Page head={<><Title>Activity</Title><p className="mt-1.5 max-w-xl text-muted">Who did what, and when. Amounts never appear here.</p></>}>
      {failed && <div className="mb-5"><ReadError error={failed.error} retry={() => void failed.refetch()} /></div>}
      {news.length === 0 && !failed && <p className="text-muted" role="status">{chain.isPending || log.isLoading ? "Reading the log" : "Nothing has happened yet."}</p>}
      <div className="grid max-w-3xl gap-4">
        {[...days].map(([name, items]) => <Group key={name} title={isToday(items[0]!.at) ? "Today" : name}><ul>{items.map((item) => <Item key={item.key} item={item} time={clock.format(item.at)} />)}</ul></Group>)}
        {news.length > count && <button type="button" onClick={() => setCount(count + PAGE)} className={`h-11 justify-self-start px-5 ${linkLook}`}>Show older</button>}
      </div>
    </Page>
  );
}
