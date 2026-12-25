import { useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { useConnection } from "wagmi";
import { hasServer } from "../lib/api";
import { useCompany, usePeople, useTeam } from "../lib/company";
import { useAuditors, useCompanyRole, useFunds } from "../lib/runs";
import { useSession } from "../lib/session";
import { Amount } from "./index";
import { Art, type ArtName } from "./art";
import { useGo } from "./motion";

/** A part of the company on a card of paper: its name, where it stands now, and its picture. The whole card is the link, and it grows into the page it opens. */
function Card({ to, art, name, children }: { to: string; art: ArtName; name: string; children: ReactNode }) {
  const words = useRef<HTMLDivElement>(null);
  const { link } = useGo();
  return (
    <li data-card={to}>
      <Link to={to} onClick={link(to, "match")} data-part="block" className="deck-card">
        <div ref={words}><h2 className="text-[1.0625rem] leading-tight tracking-[-0.015em]">{name}</h2><p className="mt-0.5 text-sm text-muted">{children}</p></div>
        <Art name={art} words={words} />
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
  return <Card to="/app/people" art="queue" name="People">{company ? count(data?.length, "person", "people", "Add who you pay") : isSuccess ? "Set up your company" : "Sign in to open"}</Card>;
}

function TeamCard() {
  const { company, isSuccess } = useCompany();
  const { data } = useTeam();
  return <Card to="/app/team" art="badge" name="Team">{company ? data && data.length < 2 ? "Add an approver" : count(data?.length, "member", "members", "") : isSuccess ? "Set up your company" : "Sign in to open"}</Card>;
}

function FundsCard({ address }: { address: `0x${string}` }) {
  const { unlocked } = useSession();
  const { left } = useFunds(address, unlocked);
  return <Card to="/app/funds" art="vault" name="Payroll funds"><span className="text-ink"><Amount value={left} /></span></Card>;
}

function AuditorsCard() {
  const { auditors, isLoading } = useAuditors();
  return <Card to="/app/auditors" art="ledger" name="Auditors">{count(isLoading ? undefined : auditors.filter((a) => a.approved).length, "approved", "approved", "None yet")}</Card>;
}
