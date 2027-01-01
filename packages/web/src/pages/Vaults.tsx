import { ArrowUpRight, Vault } from "lucide-react";
import { useAccount, useCreateVaults } from "../lib/account";
import { useSponsoredGas } from "../lib/gasless";
import { BNB_FAUCET_URL } from "../lib/links";
import { explain } from "../lib/tx";
import { Box, Button, Problem } from "../ui";
import { linkLook } from "../ui/Access";

/** Shown until the business has its own payroll vault and bills vault. One wallet confirmation creates both. */
export function VaultSetup() {
  const { company } = useAccount();
  const vaults = useCreateVaults();
  const sponsored = useSponsoredGas();
  if (!company) return null;
  return (
    <Box title="Create your vaults" className="max-w-xl">
      <p className="text-muted">Your business gets its own payroll vault and bills vault, owned by this wallet. One confirmation in your wallet creates both.</p>
      <Button className="mt-5 h-12" onClick={() => vaults.mutate(company.id)} disabled={vaults.isPending}>
        {!vaults.isPending && <Vault aria-hidden="true" />}
        {vaults.isPending ? "Confirm in your wallet" : "Create my vaults"}
      </Button>
      {vaults.error && <div className="mt-4"><Problem>{explain(vaults.error)}</Problem></div>}
      {sponsored ? <p className="mt-4 text-sm text-muted">Veyro pays the network fee for this wallet.</p> : <p className="mt-4 text-sm text-muted">The network fee is paid in test BNB. <a href={BNB_FAUCET_URL} target="_blank" rel="noreferrer" className={`${linkLook} inline-flex items-center gap-1`}>Claim test BNB from the BNB Chain faucet<ArrowUpRight className="size-4" aria-hidden="true" /></a></p>}
    </Box>
  );
}
