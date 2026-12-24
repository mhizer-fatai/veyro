import type { Db } from "../db/types.js";
import type { RelayerChain, RelayerConfig } from "./relayer.js";
import { createOrganizationsService } from "./organizations.js";
import { createDirectoriesService } from "./directories.js";
import { createPayrollService } from "./payroll.js";
import { createInvoicesService } from "./invoices.js";
import { createApprovalsService } from "./approvals.js";
import { createComplianceService } from "./compliance.js";
import { createRelayerService } from "./relayer.js";
import { createAuditService } from "./audit.js";

export interface ServiceDeps {
  relayerChain: RelayerChain | null;
  relayerConfig: RelayerConfig;
}

/** Instantiates all domain services bound to a database handle. */
export function createServices(db: Db, deps: ServiceDeps) {
  return {
    organizations: createOrganizationsService(db),
    directories: createDirectoriesService(db),
    payroll: createPayrollService(db),
    invoices: createInvoicesService(db),
    approvals: createApprovalsService(db),
    compliance: createComplianceService(db),
    relayer: createRelayerService({ db, chain: deps.relayerChain, config: deps.relayerConfig }),
    audit: createAuditService(db),
  };
}

export type Services = ReturnType<typeof createServices>;
