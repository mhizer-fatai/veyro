import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { useConnection } from "wagmi";
import { hasServer } from "../lib/api";
import { useCompany, usePeople, useTeam } from "../lib/company";
import { useAuditors, useCompanyRole, useFunds } from "../lib/runs";
import { useSession } from "../lib/session";
import { Amount, WalletMark } from "./index";
import { useGo } from "./motion";

/** A part of the company: its name, where it stands now, and the wallets in it. The whole card is the link, and it grows into the page it opens. */
function Card({ to, name, wallets = [], children }: { to: string; name: string; wallets?: string[]; children: ReactNode }) {
  const { link } = useGo();
  return (
    <li data-card={to}>
      <Link to={to} onClick={link(to, "match")} data-part="block" className="deck-card">
        <span className="flex items-center justify-between"><h2 className="text-base leading-tight tracking-[-0.015em]">{name}</h2><ChevronRight className="-mr-1 size-4.5 text-muted" aria-hidden="true" /></span>
        <span>
          {wallets.length > 0 && <span className="deck-wallets">{wallets.slice(0, 4).map((wallet) => <WalletMark key={wallet} address={wallet} className="size-8" />)}</span>}
          <span className="block text-sm text-muted">{children}</span>
        </span>
      </Link>
    </li>
  );
}

/** What the people who run payroll look after between two paydays. Nobody else sees it. */
export function Deck() {
  const { address } = useConnection();
  const { isOwner } = useCompanyRole(address);
  const { company } = useCompany();
  if (!isOwner && !company) return null;
  return (
    <nav aria-label="Company"><ul className="deck">
      {hasServer && <PeopleCard />}
      {isOwner && address && <FundsCard address={address} />}
      {isOwner && <AuditorsCard />}
      {hasServer && <TeamCard />}
    </ul></nav>
  );
}

const count = (n: number | undefined, one: string, many: string, none: string) => (n === undefined ? "–" : n === 0 ? none : `${n} ${n === 1 ? one : many}`);

function PeopleCard() {
  const { company, isSuccess } = useCompany();
  const { data } = usePeople();
  return <Card to="/app/people" name="People" wallets={data?.map((p) => p.walletAddress)}>{company ? count(data?.length, "person", "people", "Add who you pay") : isSuccess ? "Set up your company" : "Sign in to open"}</Card>;
}

function TeamCard() {
  const { company, isSuccess } = useCompany();
  const { data } = useTeam();
  return <Card to="/app/team" name="Team" wallets={data?.map((m) => m.walletAddress)}>{company ? data && data.length < 2 ? "Add an approver" : count(data?.length, "member", "members", "") : isSuccess ? "Set up your company" : "Sign in to open"}</Card>;
}

function FundsCard({ address }: { address: `0x${string}` }) {
  const { unlocked } = useSession();
  const { left } = useFunds(address, unlocked);
  return <Card to="/app/funds" name="Payroll funds"><span className="deck-figure"><Amount value={left} /></span>cUSDC</Card>;
}

function AuditorsCard() {
  const { auditors, isLoading } = useAuditors();
  const approved = auditors.filter((a) => a.approved);
  return <Card to="/app/auditors" name="Auditors" wallets={approved.map((a) => a.address)}>{count(isLoading ? undefined : approved.length, "approved", "approved", "None yet")}</Card>;
}
