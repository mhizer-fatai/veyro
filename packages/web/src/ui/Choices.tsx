import { Building2, UserRound } from "lucide-react";
import type { MouseEvent } from "react";
import { buttonLook, Step } from "./index";

const choices = [
  { side: "business", icon: Building2, name: "Business", line: "Run your business privately.", does: ["Run encrypted payroll", "Pay supplier bills", "Get paid by other businesses"], go: "Continue as a business" },
  { side: "employee", icon: UserRound, name: "Employee", line: "Get paid privately.", does: ["Claim your username", "See your payslips", "Keep your pay private"], go: "Continue as an employee" },
] as const;

/** The two kinds of account, on the public page and at the start of the app. */
export function Choices({ onPick }: { onPick: (to: string, event: MouseEvent) => void }) {
  return (
    <div className="choices">
      {choices.map(({ side, icon: Icon, name, line, does, go }) => {
        const to = `/app/start?as=${side}`;
        return (
          <a key={side} href={to} onClick={(e) => onPick(to, e)} className="choice glass">
            <h3><Icon strokeWidth={1.75} aria-hidden="true" />{name}</h3>
            <p>{line}</p>
            <ul>{does.map((one) => <li key={one}><Step done />{one}</li>)}</ul>
            <span className={`${buttonLook()} h-12 w-full`}>{go}</span>
          </a>
        );
      })}
    </div>
  );
}
