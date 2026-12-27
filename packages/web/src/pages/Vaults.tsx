import { Vault } from "lucide-react";
import { useAccount, useCreateVaults } from "../lib/account";
import { explain } from "../lib/tx";
import { Box, Button, Problem } from "../ui";

/** Shown until the business has its own payroll vault and bills vault. One wallet confirmation creates both. */
export function VaultSetup() {
  const { company } = useAccount();
  const vaults = useCreateVaults();
  if (!company) return null;
  return (
    <Box className="max-w-xl py-6">
      <h2 className="text-xl">Create your vaults</h2>
      <p className="mt-1.5 text-muted">Your business gets its own payroll vault and bills vault, owned by this wallet. One confirmation in your wallet creates both.</p>
      <Button className="mt-5 h-12" onClick={() => vaults.mutate(company.id)} disabled={vaults.isPending}>
        {!vaults.isPending && <Vault aria-hidden="true" />}
        {vaults.isPending ? "Confirm in your wallet" : "Create my vaults"}
      </Button>
      {vaults.error && <div className="mt-4"><Problem>{explain(vaults.error)}</Problem></div>}
    </Box>
  );
}
