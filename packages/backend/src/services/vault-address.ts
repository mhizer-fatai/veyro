import type { DbExecutor } from "../db/types.js";
import { CHAIN_ID } from "../config/deployment.js";
import { BadRequestError, NotFoundError } from "../errors.js";
import * as orgsRepo from "../repositories/organizations.js";
import * as vaultsRepo from "../repositories/vaults.js";
import type { VaultKind } from "../repositories/vaults.js";

/**
 * The on-chain vault that belongs to the business, used to verify a submitted transaction.
 * - If the indexer has already registered the business's vault from a VeyroVaults
 *   `BusinessVaultsCreated` event, that chain-derived registry entry is authoritative.
 * - Before the event is indexed, the owner-attested address saved on the organization is used.
 * - If both exist they must agree.
 */
export async function resolveVaultAddress(db: DbExecutor, orgId: string, kind: VaultKind): Promise<string> {
  const org = await orgsRepo.getOrganizationById(db, orgId);
  if (!org) throw new NotFoundError("Organization not found");
  const field = (kind === "payroll" ? org.payrollVaultAddress : org.invoicePayAddress)?.toLowerCase() ?? null;
  const registered = await vaultsRepo.findVaultForOrg(db, CHAIN_ID, orgId, kind);
  if (registered) {
    if (field && field !== registered.address) {
      throw new BadRequestError("The business's vault address does not match the on-chain VeyroVaults registry");
    }
    return registered.address;
  }
  if (!field) {
    throw new BadRequestError(
      kind === "payroll"
        ? "This business has no payroll vault yet — create your vaults first"
        : "This business has no bills vault yet — create your vaults first",
    );
  }
  return field;
}
