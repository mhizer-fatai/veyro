import { ArrowUpRight, Fuel } from "lucide-react";
import { BNB_FAUCET_URL } from "../lib/links";
import { buttonLook } from "./index";

/** Every transaction costs a little test BNB. This opens the official BNB Chain testnet faucet in a new tab. */
export function FaucetLink({ quiet = false, className = "" }: { quiet?: boolean; className?: string }) {
  return (
    <a href={BNB_FAUCET_URL} target="_blank" rel="noreferrer" className={`${buttonLook(quiet ? "quiet" : "primary")} ${className}`}>
      <Fuel aria-hidden="true" />Get test BNB<ArrowUpRight aria-hidden="true" />
    </a>
  );
}
