import type { Db } from "../db/types.js";
import type { ChainVerifier } from "./chain-verifier.js";
import { createOrganizationsService } from "./organizations.js";
import { createDirectoriesService } from "./directories.js";
import { createPayrollService } from "./payroll.js";
import { createInvoicesService } from "./invoices.js";
import { createClaimsService } from "./claims.js";

export interface ServiceDeps {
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
  };
}

export type Services = ReturnType<typeof createServices>;
