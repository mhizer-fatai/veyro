import { parseAbi } from "viem";

/**
 * Event ABIs mirrored from packages/contracts/src/*.sol (keep in sync with the
 * exported ABIs in packages/contracts/abis). Shared by the indexer and the
 * on-chain transaction verifier.
 */

/** VeyroVaults — issues one payroll vault + one bills vault per business wallet. */
export const VEYRO_VAULTS_EVENTS = parseAbi([
  "event BusinessVaultsCreated(address indexed owner, address indexed payrollVault, address indexed invoicePay, uint64 timestamp)",
]);

/** VeyroPayrollVault (v2). */
export const PAYROLL_EVENTS = parseAbi([
  "event BudgetCapSet(address indexed setter, bytes32 budgetCapHandle, uint64 timestamp)",
  "event VaultFunded(address indexed from, bytes32 amountHandle, uint64 timestamp)",
  "event RunCreated(bytes32 indexed runId, address indexed creator, uint256 indexed payslipCount, string label, bytes32 totalGrossHandle, bytes32 totalTaxHandle, bytes32 totalNetHandle, bytes32 withinBudgetHandle, uint64 timestamp)",
  "event BudgetCheckRequested(bytes32 indexed runId, bytes32 withinBudgetHandle, uint64 timestamp)",
  "event BudgetCertified(bytes32 indexed runId, bool passed, uint64 timestamp)",
  "event SolvencyCheckRequested(bytes32 indexed runId, bytes32 solventHandle, uint64 epoch, uint64 timestamp)",
  "event SolvencyCertified(bytes32 indexed runId, bool passed, uint64 epoch, uint64 timestamp)",
  "event RunExecuted(bytes32 indexed runId, uint256 indexed payslipCount, bytes32 totalNetHandle, bytes32 totalTaxHandle, bytes32 taxEscrowHandle, uint64 timestamp)",
  "event RunCancelled(bytes32 indexed runId, uint64 timestamp)",
]);

/** VeyroInvoicePay (v2). */
export const INVOICE_EVENTS = parseAbi([
  "event InvoiceCreated(bytes32 indexed invoiceId, bytes32 indexed referenceHash, address indexed vendor, uint16 whtBps, bytes32 amountHandle, bytes32 whtHandle, bytes32 netHandle, uint64 timestamp)",
  "event InvoicePaid(bytes32 indexed invoiceId, address indexed vendor, bytes32 netHandle, bytes32 whtHandle, bytes32 taxEscrowHandle, uint64 timestamp)",
  "event SolvencyCheckRequested(bytes32 indexed invoiceId, bytes32 solventHandle, uint64 epoch, uint64 timestamp)",
  "event SolvencyCertified(bytes32 indexed invoiceId, bool passed, uint64 epoch, uint64 timestamp)",
  "event InvoiceCancelled(bytes32 indexed invoiceId, uint64 timestamp)",
  "event BatchSettled(uint256 indexed count, uint64 timestamp)",
]);
