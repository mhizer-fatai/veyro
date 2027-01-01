# Veyro contracts — v2 specification

Status: **implemented and tested** in Foundry (`forge test`: 51/51). `VeyroVaults` is **not yet deployed** to BSC Testnet (97); the existing `deployments/97.json` still points at the legacy single-owner v1 contracts until Sprint 2 deploys it.

This file is the Spec-IR for the `spec-to-code-compliance` audit: every behaviour below is checked in `test/VeyroVaults.t.sol`, `test/VeyroPayrollVault.t.sol` or `test/VeyroInvoicePay.t.sol`.

---

## 1. Actors and trust model

| Actor | Capabilities |
|---|---|
| **Zama FHEVM host** | ACL, FHEVM executor and KMS verifier, resolved by chain id through `ZamaMultiChainConfig` (97 testnet / 56 mainnet). |
| **Zama Wrappers Registry** | Source of truth for the ERC-7984 confidential token; the deploy script resolves and validates it (never a self-deployed wrapper). |
| **`VeyroVaults`** | Holds the immutable token address; deploys one payroll vault + one invoice vault per business wallet; public registry. No owner, no admin functions. |
| **Business wallet (owner)** | Sole admin of its own two vaults. Encrypts inputs client-side with the Zama relayer SDK, signs transactions, pays gas. |
| **Employee wallet** | Recipient of payroll. Can decrypt only its own payslip rows. |
| **Business partner wallet (vendor)** | Recipient of invoice settlement. Can decrypt its own invoice amounts. |
| **Public** | Reads metadata, events, handles; reads the 1-bit `withinBudget` boolean once the owner makes it publicly decryptable. |

There are no operator, approver, auditor, compliance or disclosure roles. The legacy `VeyroComplianceACL` contract and all auditor/disclosure/operator code were removed.

---

## 2. `VeyroVaults`

```
constructor(IERC7984 paymentToken_)
  - reverts ZeroToken() if paymentToken_ == address(0)
  - paymentToken is immutable

createBusinessVaults() external returns (address payrollVault, address invoicePay)
  - reverts VaultsAlreadyCreated(msg.sender) if the caller already has a pair
  - deploys VeyroPayrollVault(paymentToken, msg.sender) and VeyroInvoicePay(paymentToken, msg.sender)
  - both vaults are owned by msg.sender
  - records payrollVaultOf[msg.sender] / invoicePayOf[msg.sender]
  - emits BusinessVaultsCreated(owner=msg.sender, payrollVault, invoicePay, block.timestamp)

getVaults(address business) view returns (address payrollVault, address invoicePay)
```

- One call, one gas payment, one pair per business wallet.
- Anyone may call it; the caller becomes the owner — no admin can create vaults on someone else's behalf.
- Runtime bytecode: 21,154 B (EIP-170 limit 24,576 B) — one contract fits both vaults.

---

## 3. `VeyroPayrollVault`

`constructor(IERC7984 paymentToken_, address initialOwner)` — token non-zero; initialises the encrypted tax escrow to `0` (`FHE.asEuint64(0)`, allowed to the contract and the owner). Inherits `Ownable`, `Pausable`, `ZamaMultiChainConfig`, `IERC7984Receiver`.

`MAX_BATCH_SIZE = 12`, `BPS_DENOMINATOR = 10_000`.

### Functions

| Function | Access | Paused? | What it does |
|---|---|---|---|
| `pause()` / `unpause()` | owner | — | Emergency stop for `createPayrollRun` and `executePayrollRun` only. |
| `setBudgetCap(externalEuint64, bytes proof)` | owner | allowed | `FHE.fromExternal` → `_budgetCap`; ACL to contract + owner; emits `BudgetCapSet`. |
| `createPayrollRun(runId, label, employees[], encryptedGross[], taxBps[], proof)` | owner | **blocked** | Validates non-zero run id, batch 1..12, equal lengths, budget cap set, non-zero and non-duplicate employees, `bps <= 10_000`. Tax uses overflow-safe decomposition. Per payslip: `gross = fromExternal`, `tax = floor(gross * bps / 10_000)`, `net = gross - tax`; totals accumulated with `FHE.add`; `withinBudget = FHE.le(totalGross, _budgetCap)`. ACL at creation: contract + owner only. Employee ACL is staged until `executePayrollRun`. Emits `RunCreated`. |
| `requestBudgetCheck(runId)` | owner | allowed | Only `CREATED`, only once. `FHE.makePubliclyDecryptable(withinBudget)`; emits `BudgetCheckRequested(runId, handle, ts)`. |
| `certifyBudget(runId, passed, decryptionProof)` | owner | allowed | Only `CREATED`, after request, only once. `FHE.checkSignatures([withinBudget], abi.encode(passed), decryptionProof)` — invalid or forged proof reverts. Sets `budgetCertified = true`, `budgetPassed = passed`; if `passed`, status → `CERTIFIED`. Emits `BudgetCertified`. |
| `requestSolvencyCheck(runId)` / `certifySolvency(runId, passed, proof)` | owner | allowed | Only `CERTIFIED`. 1-bit certificate `balance >= totalGross128 + reservedGross + taxEscrow` (euint128, no wrap); passing reserves `totalGross` and advances the epoch, invalidating stale pending certificates. False may be re-requested after funding. Emits `SolvencyCheckRequested` / `SolvencyCertified`. |
| `executePayrollRun(runId)` | owner | **blocked** | Only `CERTIFIED` with `budgetPassed == true` and an active solvency reservation (consumed before paying). Marks `EXECUTED` + `executedAt` before external calls (CEI). For each payslip: `allowTransient(net, token)`, `paymentToken.confidentialTransfer(employee, net)`. `_taxEscrow = FHE.add(_taxEscrow, totalTax)`; re-allows escrow to contract + owner. Emits `RunExecuted`. |
| `cancelRun(runId)` | owner | allowed | Only `CREATED` or `CERTIFIED` → `CANCELLED`; releases any solvency reservation. Emits `RunCancelled`. |
| `onConfidentialTransferReceived(...)` | payment token only | — | ERC-7984 receiver hook; returns an allowed encrypted `true`; emits `VaultFunded(from, amountHandle, ts)`. |

### Views

`getRun(runId)`, `getPayslip(runId, index)`, `getPayslips(runId)`, `getPayslipCount(runId)`, `getBudgetCap()`, `getTaxEscrow()`, `withinBudget(runId)`, `solvent(runId)`, `getReservedGross()`, `solvencyEpoch()`.

### State machine

```
NONE ──createPayrollRun──▶ CREATED ──certifyBudget(true)──▶ CERTIFIED ──solvency certificate (reservation)──▶ CERTIFIED+reserved ──executePayrollRun──▶ EXECUTED (terminal)
                              │                                 │
                              ├─ certifyBudget(false): stays CREATED, budgetCertified=true, never executable/certifiable again
                              └──────────── cancelRun ──────────┴──▶ CANCELLED (terminal)
```

### Events

`BudgetCapSet`, `VaultFunded`, `RunCreated`, `BudgetCheckRequested`, `BudgetCertified`, `SolvencyCheckRequested`, `SolvencyCertified`, `RunExecuted`, `RunCancelled`, `TaxRemitted` + OZ `Paused` / `Unpaused`.

### Errors

`ZeroToken`, `NotPaymentToken`, `RunExists`, `BadBatchSize`, `LengthMismatch`, `BudgetCapNotSet`, `BadStatus`, `AlreadyRequested`, `AlreadyCertified`, `NotRequested`, `BudgetNotPassed`, `ZeroEmployee`, `DuplicateEmployee`, `ZeroRunId`, `ZeroRecipient`, `BpsTooHigh`, `SolvencyNotPassed`, `StaleSolvencyCertificate`, `SolvencyAlreadyReserved` (+ inherited `OwnableUnauthorizedAccount`, `OwnableInvalidOwner`, `EnforcedPause`, `ExpectedPause`).

---

## 4. `VeyroInvoicePay`

`constructor(IERC7984 paymentToken_, address initialOwner)` — same token/owner rules and encrypted `_taxEscrow` initialisation. Inherits `Ownable`, `Pausable`, `ZamaMultiChainConfig`.

`BPS_DENOMINATOR = 10_000`.

| Function | Access | Paused? | What it does |
|---|---|---|---|
| `pause()` / `unpause()` | owner | — | Emergency stop for `createInvoice`, `payInvoice`, `payInvoiceBatch` only. |
| `createInvoice(invoiceId, referenceHash, vendor, whtBps, encryptedAmount, proof)` | owner | **blocked** | Validates no existing invoice, non-zero vendor, `whtBps <= 10_000`. `amount = fromExternal`; `wht = floor(amount * whtBps / 10_000)`; `net = amount - wht`; ACL at creation: contract + owner only. Vendor ACL is staged until payment. `referenceHash` must be a salted commitment, not an unsalted invoice-number hash. Emits `InvoiceCreated`. |
| `requestSolvencyCheck(invoiceId)` / `certifySolvency(invoiceId, passed, proof)` | owner | allowed | 1-bit certificate `balance >= amount + reservedGross + taxEscrow` (euint128); passing reserves `amount` and advances the epoch, invalidating stale pending certificates. False may be re-requested after funding. Emits `SolvencyCheckRequested` / `SolvencyCertified`. |
| `payInvoice(invoiceId)` | owner | **blocked** | Only `CREATED` with an active solvency reservation (consumed before paying). Marks `PAID` + `paidAt` first; `allowTransient(net, token)`, `paymentToken.confidentialTransfer(vendor, net)`; `_taxEscrow = FHE.add(_taxEscrow, wht)`; re-allows escrow to contract + owner. Emits `InvoicePaid`. |
| `payInvoiceBatch(invoiceIds[])` | owner | **blocked** | Rejects empty or >10 batch; calls `_payInvoice` for each (each needs its own solvency reservation; their sum reserves the batch gross); any failure reverts the whole transaction. Emits `BatchSettled(count, ts)`. |
| `remitTax(recipient)` (both vaults) | owner | **blocked** | Transfers the escrow ledger amount; ledger reduced only by actual transferred amount (zero if vault short). Escrow is not segregated before remittance. Emits `TaxRemitted`. |
| `cancelInvoice(invoiceId)` | owner | allowed | Only `CREATED` → `CANCELLED`. Emits `InvoiceCancelled`. |

### Views

`getInvoice(invoiceId)`, `getTaxEscrow()`, `solvent(invoiceId)`, `getReservedGross()`, `solvencyEpoch()`.

### State machine

```
NONE ──createInvoice──▶ CREATED ──solvency certificate (reservation)──▶ CREATED+reserved ──payInvoice / payInvoiceBatch──▶ PAID (terminal)
                            └──────────── cancelInvoice ─────────▶ CANCELLED (terminal)
```

### Events

`InvoiceCreated`, `SolvencyCheckRequested`, `SolvencyCertified`, `InvoicePaid`, `InvoiceCancelled`, `BatchSettled`, `VaultFunded`, `TaxRemitted` + OZ `Paused` / `Unpaused`.

### Errors

`ZeroToken`, `InvoiceExists`, `ZeroVendor`, `BpsTooHigh`, `InvoiceNotPayable`, `InvoiceNotCancellable`, `EmptyBatch`, `BadBatchSize`, `ZeroInvoiceId`, `ZeroReferenceHash`, `DuplicateReferenceHash`, `NotPaymentToken`, `ZeroRecipient`, `SolvencyNotPassed`, `StaleSolvencyCertificate`, `SolvencyAlreadyReserved` (+ inherited Ownable / Pausable errors).

---

## 5. Privacy model

| Public (cleartext, on-chain) | Encrypted (FHE handle only) |
|---|---|
| `VeyroVaults` registry: business wallet, its vault addresses | — |
| Vault: owner, run id, label, creator, timestamps, status, payslip count, employee wallets, tax rates (bps), all handles | `gross`, `tax`, `net`, `totalGross`, `totalTax`, `totalNet`, `withinBudget`, budget cap, tax escrow |
| Invoice vault: owner, invoice id, reference hash, vendor wallet, WHT rate (bps), timestamps, status, all handles | `amount`, `wht`, `net`, tax escrow |
| Budget and solvency results: single 1-bit `passed` booleans (after request + KMS certificate), solvency epoch | everything else about the run/invoice, including balance and reserved total |
| Token: encrypted transfer handles/events | balances and transfer amounts |

The backend never receives an amount; it stores names, usernames, references and the handles read back from the chain.

## 6. ACL matrix

| Handle | Allowed to decrypt |
|---|---|
| Payslip `gross` / `tax` / `net` | contract + `owner()` at creation; that payslip's `employee` only after execution |
| Run `totalGross` / `totalTax` / `totalNet` | contract, `owner()` |
| `withinBudget` | contract, `owner()`, then publicly decryptable after `requestBudgetCheck` |
| `solvent` (run/invoice) | contract, `owner()`, then publicly decryptable after `requestSolvencyCheck` |
| `_reservedGross` | contract, `owner()` (re-allowed on every rotation) |
| vault token balance | token contract + vault (holder) — the vault computes solvency over it without decrypting |
| `_taxEscrow` | contract, `owner()` (re-allowed on every rotation) |
| Invoice `amount` / `wht` / `net` | contract + `owner()` at creation; that invoice's `vendor` only after payment |
| `net` during payout | contract, `owner()`, recipient (granted in the payout transaction), plus transient access for `paymentToken` for that transaction only |

No other wallet can decrypt these handles. Staged ACL means a recipient also cannot decrypt a merely-created/certified/cancelled obligation; access begins only at execution/payment and cannot be revoked afterwards. `test_aclIsolation_*` asserts cross-recipient isolation, and creation tests assert recipient decryption reverts before payout.

---

## 7. Invariants and verification

| ID | Target | Property | Verified by |
|---|---|---|---|
| INV-01 | Payroll vault | `totalGross == Σ payslip.gross`, `totalTax == Σ payslip.tax`, `totalNet == Σ payslip.net` | `test_invariants_totalsMatchPayslipsAndEscrowIsSumOfExecutedTax` |
| INV-02 | Payroll vault | `_taxEscrow` increases only by `run.totalTax` of an executed run | same + `test_budgetFlow_withinBudget_executesAndEscrowsTax` |
| INV-03 | Payroll vault | only legal status transitions; `EXECUTED` / `CANCELLED` are terminal | `test_cancelRun_fromCreatedAndCertified_blocksExecution`, `test_executedRun_isTerminal`, `test_budgetFlow_overBudget_cannotExecuteOrRecertify` |
| INV-04 | Payroll vault | execute requires `CERTIFIED` + `budgetPassed` + active solvency reservation; budget certification happens once and only with a valid KMS proof | `test_budgetFlow_*`, `test_forgedBudgetCertification_reverts`, `test_requestBudgetCheck_cannotBeRequestedTwice`, `test_certify_revertsBeforeRequest` |
| INV-05 | Invoice vault | each invoice is paid at most once; batched status changes are atomic (settlement requires a solvency reservation per invoice); `_taxEscrow == Σ wht` of paid invoices | `test_invariants_escrowEqualsSumOfPaidWht`, `test_payInvoice_preventsDoublePayment`, `test_payInvoiceBatch_isAtomicWhenOneInvoiceCannotPay`, `test_payInvoiceBatch_settlesAtomicallyAndAccumulatesEscrow` |
| INV-06 | Both vaults | `tax/wht = floor(gross/amount * bps / 10_000)`; `net = gross/amount − tax/wht` for every `bps ∈ [0, 10_000]` | `testFuzz_taxMath_matchesFloor`, `testFuzz_whtMath_matchesFloor` (256 fuzz runs each), `test_boundaries_zeroAndFullWithholding` |
| INV-07 | Both vaults | ACL isolation between employees and vendors | `test_aclIsolation_employeeCannotDecryptOthersOrTotals`, `test_aclIsolation_vendorCannotDecryptAnotherVendorsInvoice` |
| INV-08 | VeyroVaults | every business gets exactly one pair; both owned by that business; shared immutable token; registry matches; reuse reverts | `test_createBusinessVaults_*`, `test_businessVaults_areIsolatedAndFullyFunctional` |
| INV-09 | Both vaults + VeyroVaults | every mutating function rejects non-owners | `test_onlyOwner_canCallEveryAdminFunction`, `test_onlyOwner_canCallEveryFunction`, cross-business isolation check |
| INV-10 | Both vaults | pause blocks new runs/invoices and payouts but never cancellation | `test_pause_blocksNewRunsAndPayouts_butNotCancellation`, `test_pause_blocksNewInvoicesAndPayments_butNotCancellation` |
| INV-11 | Both vaults | `balance >= reservedGross + taxEscrow` invariant: underfunded obligations cannot execute/pay, concurrent certificates cannot double-spend, stale certificates revert, tax escrow counts against available balance, cancellation releases reservations | `test_solvency_*` in both vault suites |

Test run: **51 passed, 0 failed** (`forge test`, ~11 s). Foundry's `TestFhevm` provides the in-memory FHEVM host with real ACL checks and KMS-signed public decryption.

---

## 8. Deliberate limitations

- **Short vault balance is silent at the token level, so solvency is certified before paying.** ERC-7984 `confidentialTransfer` selects `0` when the balance is insufficient instead of reverting. The vault therefore requires a passing 1-bit solvency certificate (`balance >= gross + reservedGross + taxEscrow`, computed in `euint128` over its ACL'd balance handle) that reserves the gross amount before execution/payment; the web `useFunds` sum is only a UX pre-check. A reservation has no expiry: it is consumed by execution/payment or released by cancellation, so an abandoned certified obligation locks its gross amount until the owner cancels it.
- **Two-step public proofs.** The contract cannot fetch KMS public decryption itself: `requestBudgetCheck`/`requestSolvencyCheck` make the 1-bit result public, the client calls Zama's public decrypt, and `certifyBudget`/`certifySolvency` verify the KMS signature on-chain. Funding that arrives by plain `confidentialTransfer` (no receiver hook) only ever increases the balance, so a pending true certificate stays true; a pending false certificate is certified false and re-requested.
- **No upgradeability.** Vaults are plain immutable contracts deployed by `VeyroVaults`; a logic change means deploying a new `VeyroVaults`.
- **Pause scope is intentionally narrow.** Pausing blocks value-moving / creating entry points; the owner can still cancel, request and certify.
- **Client-chosen IDs.** `runId` / `invoiceId` are opaque `bytes32` values from the client; uniqueness is enforced on-chain (status NONE) and in the backend database.
- **Plaintext tax rate.** `taxBps` / `whtBps` are public inputs (needed as plaintext operands for the FHE scalar multiplication); the resulting tax amount stays encrypted.
- **Overflow bound.** `gross * bps` must fit in `uint64`; the web caps input amounts at `floor((2^64 − 1) / 10_000)` units.
- **Ownership transfer** exists through OZ `Ownable.transferOwnership` but there is no product flow for it yet.

---

## 9. Spec ↔ code alignment notes

| Item | State |
|---|---|
| Auditor / compliance / selective-disclosure / operator code from v1 | **Removed** from contracts; `VeyroComplianceACL.sol` deleted. |
| Single shared owner-only vaults (v1 deployment) | **Replaced in code** by `VeyroVaults` per-business pairs. The v1 contracts remain on chain at their old addresses and in git history; `deployments/97.json` still points to them until Sprint 2. |
| Web app `APPROVED` ("Ready to pay") step for bills | Backend-only; on-chain invoices go `CREATED → PAID / CANCELLED`. |
| Web `links.ts` / `runs.ts` reading one global `VAULT` / `INVOICES` | Out of date for v2 — Sprint 2 wires per-org `payrollVaultAddress` / `invoicePayAddress` from the org record + a deploy step using `VeyroVaults`. |
| Web `sync-abi.mjs` | Updated: `veyroVaultsAbi` added, `complianceAbi` removed. |

---

## 10. Deployment

```bash
cd packages/contracts
forge build
node scripts/export-abis.mjs                         # abis/{VeyroVaults,VeyroPayrollVault,VeyroInvoicePay,...}.json
node scripts/deploy.mjs                              # needs >= 0.01 tBNB in DEPLOYER_PRIVATE_KEY's wallet
# or:
forge script script/DeployVeyro.s.sol:DeployVeyro --rpc-url $BSC_TESTNET_RPC_URL --private-key $DEPLOYER_PRIVATE_KEY --broadcast
```

`scripts/deploy.mjs` writes `deployments/97.json` in the v2 schema:

```json
{
  "chainId": 97,
  "network": "BNB Smart Chain Testnet",
  "deployedAt": 0,
  "deployer": "0x...",
  "wrapperRegistry": "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43",
  "underlyingToken": "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC",
  "confidentialToken": "0xbD875FBC6048461f703691793049Da082CeF9e78",
  "veyroVaults": "0x...",
  "txHashes": { "veyroVaults": "0x..." },
  "blocks": { "veyroVaults": 0 },
  "links": { "explorer": "https://testnet.bscscan.com" }
}
```
