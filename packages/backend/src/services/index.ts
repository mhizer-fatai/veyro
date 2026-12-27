import type { Db } from "../db/types.js";
import type { RelayerChain, RelayerConfig } from "./relayer.js";
import type { ChainVerifier } from "./chain-verifier.js";
import { createOrganizationsService } from "./organizations.js";
import { createDirectoriesService } from "./directories.js";
import { createPayrollService } from "./payroll.js";
import { createInvoicesService } from "./invoices.js";
import { createClaimsService } from "./claims.js";
import { createRelayerService } from "./relayer.js";

export interface ServiceDeps {
  relayerChain: RelayerChain | null;
  relayerConfig: RelayerConfig;
  /** Verifies transaction hashes against the chain before workflow states advance. */
  chainVerifier: ChainVerifier;
}

/** Instantiates all domain services bound to a database handle. */
export function createServices(db: Db, deps: ServiceDeps) {
  return {
    organizations: createOrganizationsService(db),
    directories: createDirectoriesService(db),
    payroll: createPayrollService(db, { verifier: deps.chainVerifier }),
    invoices: createInvoicesService(db, { verifier: deps.chainVerifier }),
    claims: createClaimsService(db),
    relayer: createRelayerService({ db, chain: deps.relayerChain, config: deps.relayerConfig }),
  };
}

export type Services = ReturnType<typeof createServices>;
