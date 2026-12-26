# Veyro

**Confidential B2B payments, accounts payable & compliant payroll for African enterprises — on BNB Smart Chain with Zama FHEVM (ERC-7984).**

Built for the **BNB Chain Privacy Hackathon** — **Zama Track ($10,000)**.
Submission deadline: **Jan 15, 2027 23:59 UTC** · Repository: [`mhizer-fatai/veyro`](https://github.com/mhizer-fatai/veyro)

> **v2 simplification — backend implemented (26 Dec 2026):** The backend now runs the **two-account model**: **Business (owner-only)** and **Employee**, with global `@usernames`, employee username claims, suppliers added by business username, a single-owner **Review & confirm** step, and **Get paid**. Auditors, extra roles, the approvals inbox and selective disclosures are retired from the API. `packages/web` is still the interim wallet-address UI and is being migrated next. See [`packages/backend/README.md`](packages/backend/README.md) for the current backend/API reference — earlier sections below that describe the interim six-role model are being updated.

> Counterparty wallet addresses, timestamps and settlement events stay **public and verifiable** on BNB Smart Chain.
> Salaries, vendor invoice totals, treasury balances and statutory withholdings stay **encrypted end-to-end** with Zama FHEVM — decryptable only by the parties an organization explicitly authorizes (CFO, the individual employee/vendor, or a scoped auditor).

---

## Table of contents

1. [What Veyro is](#what-veyro-is)
2. [Roles & permissions](#roles--permissions)
3. [How it works](#how-it-works)
4. [Confidentiality boundary](#confidentiality-boundary)
5. [Architecture](#architecture)
6. [Smart contracts (BNB Smart Chain Testnet 97)](#smart-contracts-bnb-smart-chain-testnet-97)
7. [Backend (`@veyro/backend`)](#backend-veyrobackend)
8. [Frontend](#frontend)
9. [Local development](#local-development)
10. [Environment variables](#environment-variables)
11. [Security model & invariants](#security-model--invariants)
12. [Build status](#build-status)
13. [Quick map for AI agents & contributors](#quick-map-for-ai-agents--contributors)

---

## What Veyro is

African businesses operating across Nigeria, Kenya, Ghana, South Africa and international supplier corridors face a structural catch-22 when paying employees, contractors and B2B suppliers:

1. **Broken legacy rails** — cross-border wires pass through 3–4 correspondent banks, take 2–5 business days and lose 3.5–6.5% to FX and fees. Stablecoins settle in seconds for cents.
2. **Radical on-chain exposure** — standard BEP-20 transfers publish every amount in cleartext. Any employee or supplier can open BscScan and read every colleague's salary, every vendor's pricing and the company's exact runway.
3. **Mixers break compliance** — anonymity pools hide *who paid whom*, trigger AML flags and fail corporate tax audits. Off-chain payroll also enables unremitted PAYE/WHT scandals.

**Veyro's answer: commercial confidentiality without anonymity.**

- Counterparties, timestamps, run/invoice IDs and settlement proofs are **public on-chain** — institutional AML/KYB traceability is preserved.
- All monetary values are Zama FHEVM ciphertexts (`euint64` handles) — salaries, invoice totals, taxes, escrow and treasury balances **never appear in cleartext** on-chain, in the backend database, in API payloads or in server logs.
- Statutory withholding (PAYE / WHT) is computed **homomorphically on-chain** (`tax = gross × bps / 10_000`) and routed to an encrypted **Statutory Tax Escrow** ledger.
- A payroll run's budget compliance is proven with a **1-bit public decryption**: the chain reveals only `withinBudget: true | false` (KMS-signed via `FHE.checkSignatures`), never a single salary.
- Approved auditors ("Observers") receive scoped ACL decryption rights; employees and vendors can issue **time-boxed selective disclosure** of a single payslip / settled invoice (e.g. proof-of-income for a landlord or lender).

### Official token — no custom mock token in production

Veyro does **not** deploy its own stablecoin or wrapper. Vaults point at the **official Zama-verified confidential token** resolved from Zama's **Confidential Token Wrappers Registry** (the registry is the source of truth). On BNB Smart Chain Testnet (97) the registry resolves:

| Item | Address |
|---|---|
| Zama Wrappers Registry | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` |
| Underlying `USDCMock` (ERC-20 faucet token) | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` |
| **`cUSDCMock`** (ERC-7984 confidential wrapper) | `0xbD875FBC6048461f703691793049Da082CeF9e78` |

Notes:
- Testnets carry no real Circle/Tether assets. On BSC Testnet today Zama lists only `cUSDCMock`; there is no confidential USDT wrapper there yet. Contracts are chain-agnostic (`ZamaMultiChainConfig` + constructor-injected `IERC7984 paymentToken`), so a chain with a verified USDT wrapper (e.g. Sepolia `cUSDTMock`) resolves that token from its registry with zero contract changes.
- `USDCMock` exposes an open `mint(address,uint256)` faucet (decimals 6, max 1,000,000 per call), so testers can mint test USDC, approve and wrap into `cUSDCMock`.

---

## Roles & permissions

| Role (`org_role`) | Persona | Can do | Can decrypt |
|---|---|---|---|
| **OWNER** | CFO / founder | Fund treasury, set encrypted budget cap, certify 1-bit budget proof, execute payroll runs, pay invoices, set operators, approve/revoke auditors, manage workspace & members | Own workspace's treasury balance, all runs, payslips, invoices, tax escrow |
| **APPROVER** | Finance approver / CFO delegate | Checker in Maker-Checker approvals (approve/reject drafts in backend) | Whatever the org grants |
| **OPS_ADMIN** | HR / AP admin (**Maker**) | Manage employee & vendor directories, draft payroll runs and vendor invoices with client-side encrypted inputs; **cannot execute payouts** | Only drafts they encrypted locally |
| **WORKER** | Employee / contractor | View own payslips, receive confidential net pay, grant/revoke time-boxed payslip disclosure | Strictly own payslips & wallet balance |
| **VENDOR** | B2B supplier | View own invoices & settlement status, grant/revoke time-boxed invoice disclosure | Strictly own invoices & received payments |
| **AUDITOR** | External CPA / tax authority (**Observer**) | Read-only review of authorized runs/invoices and tax escrow; export reconciliation | Scoped on-chain ACL grants only |

**Maker-Checker split:** HR/AP operators (`OPS_ADMIN`) create drafts; only the contract owner wallet (CFO) can request/certify the budget proof and execute/pay on-chain. The backend independently enforces the same separation through RBAC, approvals and audit logging.

---

## How it works

### Confidential payroll lifecycle

1. **Directory** — Org onboarding: employee records (name, email, country, TIN, department) are stored off-chain in PostgreSQL, never on-chain.
2. **Fund vault** — CFO wraps `USDCMock` → `cUSDCMock` via the official wrapper, then funds the vault with `cUSDCMock.confidentialTransferAndCall(vault, encryptedAmount, inputProof, "")` (ERC-7984 receiver hook).
3. **Budget cap** — CFO sets an encrypted per-cycle budget cap: `Vault.setBudgetCap(externalEuint64 cap, inputProof)`.
4. **Draft run** — HR/AP (`operator`) creates a run in the browser. Gross salaries are encrypted locally into `externalEuint64` handles with one ZK input proof:
   `Vault.createPayrollRun(runId, label, employees[], encryptedGross[], taxBps[], inputProof)`.
   The contract derives `tax = gross × bps / 10_000` and `net = gross − tax` homomorphically (~no plaintext ever leaves the browser). Max **12 payslips per run** (`MAX_BATCH_SIZE`).
5. **Budget proof request** — CFO calls `Vault.requestBudgetCheck(runId)`; the `withinBudget` boolean handle (`FHE.le(totalGross, budgetCap)`) becomes publicly decryptable.
6. **KMS public decryption** — off-chain Zama SDK public decryption returns `(passed, decryptionProof)`.
7. **Certify** — CFO calls `Vault.certifyBudget(runId, passed, decryptionProof)`; the contract verifies KMS signatures with `FHE.checkSignatures`. Only the 1-bit outcome becomes public.
8. **Execute** — CFO calls `Vault.executePayrollRun(runId)`. For every payslip the vault grants transient ACL access to the payment token and calls `cUSDCMock.confidentialTransfer(employee, net)`. Withheld tax is added to the encrypted `taxEscrow` handle and ACL-propagated to approved auditors. If all or part of a transfer exceeds balance, ERC-7984 transfers `0` silently (no revert that would leak balance).

### B2B invoice-to-pay lifecycle

1. **Vendor directory** — legal name, country, tax ID, verified wallet, WHT rate (bps) and Net-15/30 terms stored off-chain.
2. **Create invoice** — AP or vendor submits invoice number, PO number, due date, optional client-side AES-256-GCM encrypted PDF, and an FHE-encrypted gross total:
   `InvoicePay.createInvoice(invoiceId, referenceHash, vendor, whtBps, encryptedAmount, inputProof)`.
   The contract computes `wht = amount × whtBps / 10_000` and `net = amount − wht` homomorphically.
3. **Approve** — Maker-Checker approval flow in the backend (approvals queue, audit trail).
4. **Settle** — owner calls `InvoicePay.payInvoice(invoiceId)` or atomically settles a batch with `payInvoiceBatch(invoiceIds[])`. WHT accrues in the encrypted tax escrow; a double-pay guard (`InvoiceStatus` must be `CREATED`) prevents duplicate settlement.
5. **Reconcile** — each `InvoicePaid` event / tx hash is indexed and bound to the off-chain invoice record for GL/CSV export.

### Auditor ("Observer") access

- Owner approves auditor on the entity contract: `Vault.setAuditor(auditor, true)` / `InvoicePay.setAuditor(auditor, true)` → the entity contract itself writes to the shared `VeyroComplianceACL`.
- Owner grants per-run / per-invoice access: `grantAuditorAccess(runId | invoiceId, auditor)` → `FHE.allow(...)` on totals, every payslip/invoice handle and the current tax escrow handle.
- On every execution the rotated tax-escrow handle is automatically re-allowed to all currently approved auditors.
- Revoking an auditor (`setAuditor(auditor, false)`) stops future grants and escrow propagation; the backend + ACL registry gate API/UI access.

### Selective disclosure (proof of income / invoice financing)

- Employee: `Vault.grantPayslipDisclosure(runId, payslipIndex, viewer, expiresAt)` → emits `DisclosureGranted(grantId, …)`, ACL-allows `viewer` on that payslip's gross/tax/net handles.
- Vendor: `InvoicePay.grantInvoiceDisclosure(invoiceId, viewer, expiresAt)` (only after `PAID`).
- Consumers must check `isDisclosureValid(grantId)` (unrevoked and `block.timestamp <= expiresAt`). Grantor revokes with `revokeDisclosure(grantId)` / `revokeInvoiceDisclosure(grantId)`. Max duration 365 days.
- **Revocation semantics:** Zama FHEVM ACL `allow` is append-only (no on-chain un-allow). Validity is enforced by the grant registry + `isDisclosureValid` + backend/API checks.

### Gas Station (testers never visit a faucet)

Hackathon auth is **connect wallet (SIWE)**; after sign-in the backend may drip testnet tBNB so testers never need a faucet. Amounts are env-configured (`RELAYER_DRIP_WEI` default `0.02 tBNB` when the wallet is below `RELAYER_MIN_BALANCE_WEI` default `0.005 tBNB`; `RELAYER_DAILY_BUDGET_WEI` default `0.2 tBNB`; `RELAYER_COOLDOWN_SECONDS` default 24 h) — lower them when the testnet relayer holds only a small bootstrap balance. The relayer is SIWE-gated, per-wallet cooldown, daily budget capped and fully logged in `gas_drips`. See [Backend](#backend-veyrobackend).

---

## Confidentiality boundary

| Data element | Visibility | Mechanism |
|---|---|---|
| Employer, employee, vendor wallet addresses | **Public** on-chain | Standard EVM addresses in events/state — AML/KYB traceability |
| Run IDs, invoice IDs, reference hashes, timestamps, tx hashes | **Public** on-chain & in DB | `bytes32` commitments / metadata |
| "Run is within approved budget" | **Public 1-bit proof** | `FHE.le(totalGross, budgetCap)` → public decryption → `FHE.checkSignatures` |
| Individual gross pay, net pay, bonuses | **Confidential** | `euint64` handles; ACL to employer, employee, auditors |
| B2B invoice totals, WHT, net | **Confidential** | `euint64` handles; ACL to employer, vendor, auditors |
| Statutory tax withheld (PAYE/WHT) & tax escrow | **Confidential** | `euint64`; homomorphic arithmetic; ACL to owner + approved auditors |
| Treasury balance (confidential token) | **Confidential** | ERC-7984 encrypted balances |
| Employee/vendor names, emails, TIN, department, tax profile | **Off-chain RBAC** | PostgreSQL only (NDPA/KDPA/GDPR) — never written on-chain |
| Invoice PDFs | **E2EE blob** | Client-side AES-256-GCM; server stores ciphertext + IV + SHA-256 only |
| Single payslip / invoice disclosure | **Selective, time-boxed** | On-chain grant + ACL `FHE.allow(handle, viewer)` + expiry/revocation registry |
| Full period ledger & reconciliation | **Auditor-scoped** | `FHE.allow(handle, auditorAddr)` via `VeyroComplianceACL` |

**Zero-plaintext guarantee:** no cleartext salary, tax or invoice amount exists in PostgreSQL, API payloads, server logs, calldata or events. Monetary columns are `CHAR(66)` ciphertext handles validated by `^0x[0-9a-f]{64}$`.

---

## Architecture

```
                         ┌──────────────────── BNB Smart Chain Testnet (97) ────────────────────┐
                         │  Zama FHEVM hosts: ACL · FHEVMExecutor · KMSVerifier                 │
                         │                                                                     │
                         │  VeyroComplianceACL ◄── VeyroPayrollVault ──┐                       │
                         │                     ◄── VeyroInvoicePay ────┼──► cUSDCMock (ERC-7984)│
                         │                                             └──► USDCMock (ERC-20)│
                         │  events: RunCreated · BudgetCertified · RunExecuted · InvoicePaid …  │
                         └─────────────────────────────────────────────────────────────────────┘
                                ▲  encrypted inputs (browser)            │  logs (viem indexer)
                                │  signed txs (user wallet)              ▼
┌───────────────────────────┴──────────┐   HTTPS / JSON   ┌────────────────────────────────────┐
│ @veyro/web (interim app)             │ ◄──────────────► │ @veyro/backend                     │
│ React 19 · Vite · viem · SIWE        │                  │ Fastify 5 · TypeScript · Zod       │
│ final UI adds in-browser FHE SDK     │                  │ SIWE + JWT · 6-role RBAC           │
└──────────────────────────────────────┘                  │ Maker-Checker · Gas Station        │
                                                          │ viem event indexer                 │
                                                          └──────────────────┬─────────────────┘
                                                                             ▼
                                                         PostgreSQL (Neon) — zero-plaintext:
                                                         orgs, RBAC, directories, handles,
                                                         workflow state, tx hashes, audit log
```

### Monorepo layout

```
veyro/
├─ packages/
│  ├─ contracts/     @veyro/contracts — Solidity + Foundry + FHEVM tests + exported ABIs
│  │  ├─ src/        VeyroComplianceACL.sol · VeyroPayrollVault.sol · VeyroInvoicePay.sol
│  │  ├─ script/     DeployVeyro.s.sol (registry-driven Forge deploy)
│  │  ├─ scripts/    viem deploy scripts + ABI export
│  │  ├─ abis/       exported ABIs (consumed by backend / UI)
│  │  ├─ test/       Foundry + @fhevm/forge tests (33)
│  │  └─ deployments/97.json   live BSC Testnet manifest
│  ├─ backend/       @veyro/backend — Fastify 5 + PostgreSQL (Neon) API + indexer
│  │  ├─ migrations/ 001_init.sql · 002_relayer.sql · 003_workflow.sql
│  │  ├─ src/        app.ts · auth/ · config/ · db/ · routes/
│  │  └─ AAS-SKILL-STACK.md  selected engineering skill stack
│  └─ web/           @veyro/web — interim React 19 + Vite 7 app wired to the live API
│     ├─ src/pages/   landing · onboarding · command center · payroll · invoices · portals · compliance · settings
│     ├─ src/components/  Veyro Ledger UI kit, dialogs, app shell, wallet modal
│     └─ src/styles.css   warm-ivory / ink-navy / emerald design tokens (Sora + Manrope)
├─ package.json      npm workspaces + root scripts (backend:*, web:*)
└─ tsconfig.base.json
```

### Tech stack

| Layer | Stack |
|---|---|
| **Smart contracts** | Solidity `^0.8.27`, `@fhevm/solidity 0.14.9`, `@openzeppelin/confidential-contracts 0.5.3`, OpenZeppelin Contracts `^5.6.1`, `ZamaMultiChainConfig`, Foundry + `@fhevm/forge 0.14.2`, forge-std v1.11.0 |
| **Backend** | Node.js ≥ 22, TypeScript 5.7, Fastify 5, Zod 3, `pg` (raw SQL, no ORM), `jose` (HS256 JWT), viem 2, PostgreSQL (Neon), Swagger/OpenAPI (`@fastify/swagger` + UI), Vitest 3, tsx |
| **Frontend (interim, `@veyro/web`)** | React 19, TypeScript 5.7, Vite 7, viem 2, custom "Veyro Ledger" CSS design system (Sora headings + Manrope body); wallet-only SIWE via EIP-1193/EIP-6963 or a browser-local test wallet. Final UI adds the Zama FHE SDK (`bscTestnet` preset) for in-browser encryption/decryption |
| **Network** | BNB Smart Chain Testnet — Chain ID **97** (mainnet-ready via `ZamaMultiChainConfig`, Chain ID 56) |

---

## Smart contracts (BNB Smart Chain Testnet 97)

### Live deployment

Manifest: [`packages/contracts/deployments/97.json`](packages/contracts/deployments/97.json)

| Contract | Address | Deployment tx | Block |
|---|---|---|---|
| **VeyroComplianceACL** | [`0xe3a1fE69190D98E407180375305F69F0A4ead964`](https://testnet.bscscan.com/address/0xe3a1fE69190D98E407180375305F69F0A4ead964) | `0xfe1ac849816fcaf07773542f847cd2ff8cb5c472840a50d0bb4cfb9453cac3a9` | 150225585 |
| **VeyroPayrollVault** | [`0xCb20C1bb396Fb79577442E2F2E531359C2c20BE0`](https://testnet.bscscan.com/address/0xCb20C1bb396Fb79577442E2F2E531359C2c20BE0) | `0x5693e8d8014d919cd86cc6211f31f5f67c6bc022347fc6f8451e5a7c603e56f6` | 150225596 |
| **VeyroInvoicePay** | [`0x4F94aB1Dc538bAF566F360e4f2Bdcce9189C7ef3`](https://testnet.bscscan.com/address/0x4F94aB1Dc538bAF566F360e4f2Bdcce9189C7ef3) | `0x69b71f7604dbd4635e2a0345fed71941bf37f5a2c9b9122ea71a8cf4e55902a1` | 150225605 |
| `cUSDCMock` (official Zama ERC-7984) | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) | resolved from registry | — |
| `USDCMock` (underlying ERC-20, faucet) | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | — | — |

Verified after deployment: bytecode present at all three addresses; `Vault.owner()` = deployer/owner; `Vault.paymentToken()` = `cUSDCMock`; `Vault.compliance()` = `VeyroComplianceACL`; `Vault.getTaxEscrow()` returns an initialized ciphertext handle (FHE constructor executed on real FHEVM).

> The hackathon deployment uses one shared vault set whose owner is the deployer wallet. The database schema already scopes `payroll_vault_address` / `invoice_pay_address` per organization so factory-deployed per-org vaults can be plugged in without schema changes.

### Contract responsibilities

| Contract | Role |
|---|---|
| `VeyroComplianceACL.sol` | Shared auditor ("Observer") registry per entity contract. Only the entity contract itself may call `setAuditor(entity, auditor, approved)`. Views: `isAuditor`, `getAuditors`, `getAuditorCount`. |
| `VeyroPayrollVault.sol` | Per-org confidential payroll vault: encrypted gross import, homomorphic PAYE (`tax = gross × bps / 10_000`, `net = gross − tax`), encrypted budget cap, 1-bit KMS-certified `withinBudget` proof, confidential batch payouts, encrypted statutory tax escrow, auditor ACL grants, employee selective disclosure, ERC-7984 receiver (`onConfidentialTransferReceived`). |
| `VeyroInvoicePay.sol` | Per-org confidential B2B invoice vault: encrypted invoice creation with homomorphic WHT split, single & atomic batch settlement, double-pay guard, encrypted WHT escrow, auditor access, vendor selective disclosure. |
| `IConfidentialTokenWrappersRegistry.sol` | Minimal interface to Zama's Wrappers Registry used by the deploy script. |

`test/mocks/MockUSDC.sol` and `test/mocks/MockConfidentialWrapper.sol` are **test-only fixtures** for local in-memory Foundry tests; they are never deployed.

### `VeyroPayrollVault` — API surface

| Group | Functions |
|---|---|
| Config (owner) | `setOperator(address, bool)`, `setBudgetCap(externalEuint64, bytes inputProof)`, `setAuditor(address, bool)` |
| Lifecycle | `createPayrollRun(bytes32 runId, string label, address[] employees, externalEuint64[] encryptedGross, uint16[] taxBps, bytes inputProof)` (operator/owner) · `requestBudgetCheck(bytes32 runId)` (owner) · `certifyBudget(bytes32 runId, bool passed, bytes decryptionProof)` (owner) · `executePayrollRun(bytes32 runId)` (owner) · `cancelRun(bytes32 runId)` (owner) |
| Compliance | `grantAuditorAccess(bytes32 runId, address auditor)` (owner) |
| Selective disclosure | `grantPayslipDisclosure(bytes32 runId, uint256 payslipIndex, address viewer, uint64 expiresAt)` (payslip's employee) · `revokeDisclosure(bytes32 grantId)` (grantor) |
| Views | `getRun`, `getPayslip`, `getPayslips`, `getPayslipCount`, `getBudgetCap`, `getTaxEscrow`, `withinBudget`, `getDisclosureGrant`, `isDisclosureValid`, `isOperator`, `paymentToken`, `compliance` |
| Constants | `MAX_BATCH_SIZE = 12`, `BPS_DENOMINATOR = 10_000`, `MAX_DISCLOSURE_DURATION = 365 days` |

Events: `OperatorUpdated`, `BudgetCapSet`, `VaultFunded`, `RunCreated`, `BudgetCheckRequested`, `BudgetCertified`, `RunExecuted`, `RunCancelled`, `AuditorUpdated`, `AuditorAccessGranted`, `DisclosureGranted`, `DisclosureRevoked`.

### `VeyroInvoicePay` — API surface

| Group | Functions |
|---|---|
| Config (owner) | `setOperator(address, bool)`, `setAuditor(address, bool)` |
| Lifecycle | `createInvoice(bytes32 invoiceId, bytes32 referenceHash, address vendor, uint16 whtBps, externalEuint64 encryptedAmount, bytes inputProof)` (operator/owner) · `payInvoice(bytes32 invoiceId)` (owner) · `payInvoiceBatch(bytes32[] invoiceIds)` (owner) · `cancelInvoice(bytes32 invoiceId)` (owner) |
| Compliance | `grantAuditorAccess(bytes32 invoiceId, address auditor)` (owner) |
| Selective disclosure | `grantInvoiceDisclosure(bytes32 invoiceId, address viewer, uint64 expiresAt)` (invoice vendor, only when `PAID`) · `revokeInvoiceDisclosure(bytes32 grantId)` (grantor) |
| Views | `getInvoice`, `getTaxEscrow`, `getDisclosureGrant`, `isDisclosureValid`, `isOperator`, `paymentToken`, `compliance` |
| Constants | `BPS_DENOMINATOR = 10_000`, `MAX_DISCLOSURE_DURATION = 365 days` |

Events: `OperatorUpdated`, `AuditorUpdated`, `InvoiceCreated`, `InvoicePaid`, `InvoiceCancelled`, `BatchSettled`, `AuditorAccessGranted`, `DisclosureGranted`, `DisclosureRevoked`.

### Implementation notes

- **Transient ACL before confidential transfers.** Before calling `paymentToken.confidentialTransfer(recipient, netHandle)` the vault calls `FHE.allowTransient(netHandle, address(paymentToken))` — the token's encrypted balance check is a binary FHE op and needs ACL access to both operands.
- **No balance-leak reverts.** ERC-7984 transfers with insufficient balance transfer `0` silently rather than reverting, so transaction success/failure cannot be used as a balance oracle.
- **Two-step unwrap.** `unwrap` is a request → KMS public decryption → `finalizeUnwrap` flow executed client-side with the official wrapper.
- **Chain-agnostic deployment.** `ZamaMultiChainConfig` picks FHEVM hosts by `block.chainid`; the deploy script resolves the official wrapper from the on-chain Wrappers Registry and refuses invalid/revoked pairs.
- **Deployment scripts.** `script/DeployVeyro.s.sol` is the primary Foundry deploy; `scripts/deploy.mjs` / `scripts/finish-deploy.mjs` are viem-based helpers used for the live BSC Testnet deployment (legacy 1 gwei txs, explicit nonces).

### Contract test coverage — 33/33 passing

| Suite | Tests | Covers |
|---|---|---|
| `ConfidentialTokenTest` *(test mocks)* | 8 | Faucet + cooldown, wrap → encrypted balance, ERC-1363 single-tx wrap, encrypted transfers, insufficient-balance → 0 (no revert leak), public-decrypt `unwrap` + `finalizeUnwrap`, balance ACL isolation |
| `VeyroPayrollVaultTest` | 14 | Encrypted gross import, homomorphic PAYE (7%), totals, per-employee ACL isolation, `withinBudget` public-decrypt + `certifyBudget` KMS verification, forged-proof rejection, confidential batch payout, tax escrow, auditor approval/grant + escrow rotation propagation, time-boxed selective disclosure + revoke, Maker-Checker split, ERC-7984 `confidentialTransferAndCall` deposit |
| `VeyroInvoicePayTest` | 11 | Encrypted invoice creation, homomorphic WHT (5% / 10%), vendor ACL isolation, confidential settlement, double-pay guard, atomic batch settlement, cancel, auditor access + escrow propagation, vendor disclosure after `PAID` + revoke, Maker-Checker split |

---

## Backend (`@veyro/backend`)

The operational backend is a **zero-plaintext SaaS control plane**: it manages organizations, RBAC, directories, Maker-Checker workflow state, E2EE invoice blobs, ciphertext-handle references, tx receipts, audit logs and the testnet event index. It never receives, computes on, or stores plaintext monetary amounts.

### Implemented today

- **Layered architecture** — `routes → controllers → services → repositories` (SQL only in repositories, tenant-scoped) with Zod validation on every boundary, typed domain errors and one error envelope `{ error, message, details? }`.
- **Fastify 5** app builder (`buildApp({ db?, authStore?, relayerChain?, relayerConfig?, rateLimits? })`) with CORS, structured Pino logging, **8 MiB body limit** (5 MiB E2EE invoice attachment + base64/JSON overhead), per-route `@fastify/rate-limit` (30/min `GET /auth/nonce`, 6/min `POST /relayer/gas`) and **Swagger UI at `/docs`** (OpenAPI JSON at `/docs/json`).
- **PostgreSQL (Neon)** — pool + `db.transaction()` helper (`src/db/pool.ts`) and SQL migration runner (`src/db/migrate.ts`, `npm run migrate`).
- **Applied migrations on Neon:** `001_init.sql`, `002_relayer.sql`, `003_workflow.sql` (18 tables + `schema_migrations`).
- **SIWE authentication** — full EIP-4361 nonce/verify flow with single-use address-bound nonces, `viem.verifyMessage`, HS256 JWT (`jose`), `requireAuth` preHandler and `createOrgGuard(db, roles, { allowApprovedAuditor? })` RBAC middleware.
- **Maker-Checker workflows** — payroll runs (submit → approve → budget-check → 1-bit certify → execute / cancel) and invoices (submit → approve → pay / batch-pay / cancel); self-approval is blocked, `OPS_ADMIN` makers may only manage their own records, and every state change writes `audit_log` in the same transaction.
- **Compliance** — approved auditor registry (mirrors `VeyroComplianceACL`), per-run / per-invoice auditor access grants, time-boxed selective disclosures (grant + revoke, ≤ 365 days), and an auditor read view that returns only granted records. Approved auditors discover their organizations through `GET /orgs` with role `AUDITOR`, without needing an `org_members` seat (revoking approval removes the workspace immediately).
- **Gas Station relayer** — SIWE-gated testnet tBNB drips with wallet balance threshold, per-wallet cooldown enforced under a row lock, UTC daily budget, `PENDING → SENT / FAILED` tracking and audit logs; viem sender in `src/services/relayer-chain.ts`.
- **BSC Testnet indexer** — viem `getLogs` poller per configured contract with DB cursors, idempotent `indexed_events` insert and side-effect projection onto payroll runs, invoices, auditor grants, disclosures and auditors.
- **Tests:** **42/42 passing** across 7 Vitest suites (`vitest run`). Integration suites boot the real Fastify app via `app.inject()` against in-process **PGlite** with the real SQL migrations; chain/relayer calls are injected fakes. `npm run typecheck` and the production `build` (`tsconfig.build.json`, excludes tests) are green.

### API endpoints (live)

All routes are under `/api/v1` except the docs. **Bearer** = JWT issued by `POST /auth/verify` (SIWE). Org-scoped routes enforce membership + role through `createOrgGuard`; `maker` restrictions are enforced in the services.

**System, auth, wallet views & Gas Station**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | — | Liveness probe (`status`, `service`, `chainId`, `timestamp`) |
| `GET` | `/health/db` | — | PostgreSQL connectivity probe |
| `GET` | `/auth/nonce?address=0x…` | — | Create a single-use SIWE nonce + EIP-4361 message (30/min per IP) |
| `POST` | `/auth/verify` | — | Verify `{ message, signature }` → `{ token, tokenType: "Bearer", expiresIn, user }` |
| `GET` | `/auth/me` | Bearer | Authenticated user `{ id, walletAddress }` |
| `GET` | `/relayer/status` | Bearer | Relayer config, RPC balance, caller's last drip + `nextEligibleAt` (never exposes the key) |
| `POST` | `/relayer/gas` | Bearer | Request a tBNB gas drip if below the minimum balance (6/min per IP + per-wallet cooldown + daily budget) |
| `GET` | `/me/payslips` | Bearer | Payslips addressed to the authenticated wallet (handles only) |
| `GET` | `/me/invoices` | Bearer | Invoices where the authenticated wallet is the vendor wallet |
| `GET` | `/me/disclosures` | Bearer | `{ granted, shared }` disclosure grants — created by / active for the caller's wallet |

**Organizations & members**

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/orgs` | Bearer | Create an organization (caller becomes `OWNER`) |
| `GET` | `/orgs` | Bearer | Organizations where the caller has an active membership; approved auditors (`compliance_auditors.approved`) also see the orgs they audit with role `AUDITOR`, without a member seat |
| `GET` | `/orgs/:orgId` | Member / auditor | Get organization profile + on-chain contract addresses |
| `PATCH` | `/orgs/:orgId` | OWNER | Update profile / contract addresses (`payrollVaultAddress`, `invoicePayAddress`) |
| `GET` | `/orgs/:orgId/members` | Member | List members |
| `POST` | `/orgs/:orgId/members` | OWNER | Add (or reactivate) a member by wallet address + role |
| `PATCH` | `/orgs/:orgId/members/:userId` | OWNER | Change role / status (last active `OWNER` is protected) |
| `DELETE` | `/orgs/:orgId/members/:userId` | OWNER | Revoke access (last active `OWNER` is protected) |

**Directories (off-chain PII: names, emails, TINs, tax profiles — never on-chain)**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/orgs/:orgId/employees` | OWNER / APPROVER / OPS_ADMIN | List employees (paginated, searchable) |
| `POST` | `/orgs/:orgId/employees` | OWNER / OPS_ADMIN | Add employee; auto-creates WORKER membership |
| `GET` | `/orgs/:orgId/employees/:employeeId` | OWNER / APPROVER / OPS_ADMIN | Get an employee |
| `PATCH` | `/orgs/:orgId/employees/:employeeId` | OWNER / OPS_ADMIN | Update an employee |
| `GET` | `/orgs/:orgId/vendors` | OWNER / APPROVER / OPS_ADMIN | List vendors (paginated, searchable) |
| `POST` | `/orgs/:orgId/vendors` | OWNER / OPS_ADMIN | Add vendor; auto-creates VENDOR membership |
| `GET` | `/orgs/:orgId/vendors/:vendorId` | OWNER / APPROVER / OPS_ADMIN | Get a vendor |
| `PATCH` | `/orgs/:orgId/vendors/:vendorId` | OWNER / OPS_ADMIN | Update a vendor |

**Payroll runs (confidential — handles only, never plaintext amounts)**

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/orgs/:orgId/payroll-runs` | OWNER / OPS_ADMIN | Create a `DRAFT` run + payslips from ciphertext handles |
| `GET` | `/orgs/:orgId/payroll-runs` | OWNER / APPROVER / OPS_ADMIN | List runs (filter by status, paginated) |
| `GET` | `/orgs/:orgId/payroll-runs/:runId` | OWNER / APPROVER / OPS_ADMIN | Get run + payslips |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/submit` | Maker (OWNER / OPS_ADMIN) | `DRAFT → AWAITING_APPROVAL`, creates a `PENDING` approval |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/budget-check` | OWNER / APPROVER / OPS_ADMIN | Record the on-chain `requestBudgetCheck` tx on a `PENDING_BUDGET_CHECK` run |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/certify` | OWNER / APPROVER / OPS_ADMIN | Record the encrypted 1-bit `certifyBudget` outcome (`true → CERTIFIED`; `false` stays `PENDING_BUDGET_CHECK`, execution blocked) |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/execute` | OWNER / OPS_ADMIN | Record on-chain `executePayrollRun` (`CERTIFIED → EXECUTED`) |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/cancel` | OWNER / creator OPS_ADMIN | Cancel before `EXECUTED`; pending approvals are auto-closed |
| `GET` | `/orgs/:orgId/payroll-runs/:runId/payslips/:position` | OWNER / APPROVER / OPS_ADMIN | Get one payslip by batch position |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/auditor-grants` | OWNER / APPROVER / OPS_ADMIN | Record on-chain auditor ACL grant (auditor must be approved) |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/payslips/:position/disclosures` | Payslip employee | Grant a time-boxed disclosure (run `EXECUTED`, ≤ 365 days) |
| `GET` | `/orgs/:orgId/payroll-runs/:runId/disclosures` | OWNER / APPROVER / OPS_ADMIN | List disclosure grants for the run's payslips |

**Invoices (B2B AP + E2EE attachments)**

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/orgs/:orgId/invoices` | OWNER / OPS_ADMIN | Create a `DRAFT` invoice (handles, optional E2EE attachment ≤ 5 MiB) |
| `GET` | `/orgs/:orgId/invoices` | OWNER / APPROVER / OPS_ADMIN | List invoices (status/vendor filters, paginated) |
| `POST` | `/orgs/:orgId/invoices/batch-pay` | OWNER / OPS_ADMIN | Record `settleInvoiceBatch` tx atomically (all invoices must be `APPROVED`, no duplicates) |
| `GET` | `/orgs/:orgId/invoices/:invoiceId` | OWNER / APPROVER / OPS_ADMIN | Get invoice (includes attachment ciphertext + IV + SHA-256) |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/submit` | Maker | `DRAFT → PENDING_APPROVAL`, creates a `PENDING` approval |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/pay` | OWNER / OPS_ADMIN | Record `payInvoice` tx (`APPROVED → PAID`) |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/cancel` | OWNER / creator OPS_ADMIN | Cancel an unpaid invoice; pending approvals are auto-closed |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/auditor-grants` | OWNER / APPROVER / OPS_ADMIN | Record on-chain auditor ACL grant (auditor must be approved) |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/disclosures` | Vendor wallet | Grant a time-boxed disclosure (invoice `PAID`, ≤ 365 days) |
| `GET` | `/orgs/:orgId/invoices/:invoiceId/disclosures` | OWNER / APPROVER / OPS_ADMIN | List disclosure grants for the invoice |

**Approvals, compliance & audit**

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/orgs/:orgId/approvals` | OWNER / APPROVER / OPS_ADMIN | Maker-Checker inbox (filter by status / entity type); enriched with the entity summary |
| `POST` | `/orgs/:orgId/approvals/:approvalId/decision` | OWNER / APPROVER (not the maker) | `{ decision: "APPROVE" \| "REJECT", note? }`; reject returns the entity to `DRAFT` |
| `GET` | `/orgs/:orgId/auditors` | OWNER / APPROVER / OPS_ADMIN | List approved/tracked auditors |
| `POST` | `/orgs/:orgId/auditors` | OWNER | Approve an auditor wallet (upsert; mirrors `VeyroComplianceACL.setAuditor`) |
| `PATCH` | `/orgs/:orgId/auditors/:wallet` | OWNER | Update / revoke auditor approval |
| `GET` | `/orgs/:orgId/auditor/access` | Approved auditor | Read view: only runs/invoices explicitly granted to the caller's wallet |
| `GET` | `/orgs/:orgId/auditor-grants` | OWNER / APPROVER / OPS_ADMIN | List per-run / per-invoice auditor access grants (filter by `auditorWallet`, `entityType`, `entityId`) |
| `GET` | `/orgs/:orgId/disclosures` | OWNER / APPROVER / OPS_ADMIN | List organization disclosure grants (filter by `entityType`, `entityId`) |
| `POST` | `/orgs/:orgId/disclosures/:disclosureId/revoke` | Grantor wallet | Revoke a disclosure grant |
| `GET` | `/orgs/:orgId/audit-log` | OWNER / APPROVER / OPS_ADMIN | Append-only audit history (metadata only — never amounts) |
| `GET` | `/docs` | — | Swagger UI (`/docs/json` for OpenAPI) |

SIWE details: nonce = 32 hex chars (16 random bytes), TTL 300 s, single-use (`auth_nonces.consumed_at`), bound to the address it was issued for; JWT TTL 28,800 s (8 h), issuer `veyro-backend`.

Error envelope: `{ error: code, message, details? }` — e.g. `400 bad_request`, `401 unauthorized`, `403 forbidden`, `404 not_found`, `409 conflict`, `429 rate_limited`, `502 upstream_error`, `503 relayer_underfunded`, `500 internal_error`. PostgreSQL constraint violations are mapped centrally (`23505` / `23503` → `409 conflict`, check/enum/format violations → `400 bad_request`).

### Database schema (zero-plaintext)

Migrations live in `packages/backend/migrations/`:

| Migration | Tables |
|---|---|
| `001_init.sql` | `organizations`, `users`, `org_members`, `auth_nonces`, `employees`, `vendors`, `payroll_runs`, `payslips`, `invoices`, `approvals`, `compliance_auditors`, `disclosure_grants`, `indexed_events`, `indexer_cursor`, `audit_log` |
| `002_relayer.sql` | `gas_drips`, `relayed_meta_txs` |
| `003_workflow.sql` | `auditor_access_grants`; `organizations.created_by`; `payroll_runs.tx_hash_cancelled`; `invoices.tx_hash_cancelled`; unique index `org_members(org_id, user_id)` |

Key schema facts:
- All monetary fields are `CHAR(66)` handles with `CHECK (col ~ '^0x[0-9a-f]{64}$')` or nullable variants: `payroll_runs.total_gross_handle`, `total_tax_handle`, `total_net_handle`, `within_budget_handle`, `tax_escrow_handle`; `payslips.gross_handle`, `tax_handle`, `net_handle`; `invoices.amount_handle`, `wht_handle`, `net_handle`.
- Enums model the state machines: `payroll_run_status` (`DRAFT → AWAITING_APPROVAL → PENDING_BUDGET_CHECK → CERTIFIED → EXECUTED | CANCELLED`), `invoice_status` (`DRAFT → PENDING_APPROVAL → APPROVED → PAID | CANCELLED`), `approval_status`, `org_role`, `member_status`.
- `approvals` implements Maker-Checker decisions per entity; `audit_log` is append-only operational history (action + metadata JSON that **must never contain amounts**); `disclosure_grants`, `compliance_auditors` and `auditor_access_grants` mirror on-chain grants with tx hashes (`auditor_access_grants` is unique per `(entity_type, entity_id, auditor_wallet)`).
- `payroll_runs` / `invoices` record the full lifecycle tx hashes: created, budget-requested / budget-certified / executed / cancelled (runs) and created / paid / cancelled (invoices).
- `invoices.attachment_ciphertext` / `attachment_iv` / `attachment_sha256` store the client-side AES-256-GCM encrypted PDF (≤ 5 MiB, 12-byte IV) — the server never holds the key.
- `indexed_events` is idempotent via `UNIQUE (chain_id, tx_hash, log_index)`; `indexer_cursor` tracks the last processed block per `(chain_id, contract_key)`.
- The only numeric amount column is `gas_drips.amount_wei` — public testnet tBNB gas drips, never customer funds.

### Architecture & modules (implemented)

Selected AAS engineering stack: [`packages/backend/AAS-SKILL-STACK.md`](packages/backend/AAS-SKILL-STACK.md) (`veyro-backend-production`, 18 skills).

```
src/
├─ app.ts            buildApp() — plugins, Swagger, rate limits, route registration
├─ index.ts          server entrypoint (+ optional indexer poller)
├─ errors.ts         AppError hierarchy (400 / 401 / 403 / 404 / 409 / 429 / 502 / 503)
├─ config/           env.ts (Zod) · relayer.ts (Gas Station limits)
├─ db/               pg.ts · pool.ts · types.ts · migrate.ts   (SQL migration runner)
├─ http/schema.ts    Zod helpers (wallet / bytes32 / uuid / pagination) + OpenAPI schema helper
├─ auth/             siwe.ts · jwt.ts · guard.ts · store.ts · routes.ts
├─ middleware/       error-handler.ts (envelope + PG code mapping) · org-guard.ts (RBAC + auditor gate)
├─ schemas/          common · orgs · directories · workflow · relayer (Zod single source of truth)
├─ routes/           HTTP-only Fastify plugins (orgs, directories, payroll, invoices, approvals, compliance, me, relayer, health)
├─ controllers/      request/response mapping + status codes (no SQL)
├─ services/         business rules, transactions, Maker-Checker state machines, Gas Station, indexer, relayer-chain
├─ repositories/     all SQL — parameterized and tenant-scoped (org_id = $1)
└─ test/             PGlite harness (real migrations) · flows/fixtures · 5 integration suites
```

1. **Organizations & membership** — create workspace (creator becomes `OWNER`), list my orgs, invite/update/revoke members by wallet address, role guards (`createOrgGuard`), last-active-OWNER protection, tenant isolation on every query.
2. **Directories** — CRUD for employees (wallet, name, country, TIN, department, tax template, `tax_bps`) and vendors (legal name, wallet, country, tax ID, `wht_bps`, payment terms); auto-creates `WORKER` / `VENDOR` memberships.
3. **Maker-Checker payroll workflow** — create draft from encrypted handles, submit for approval, approvals inbox/decide (maker cannot decide own request), record budget-request/certify/execute/cancel tx hashes, worker payslip listing, strict status transitions; `certify(passed=false)` keeps the run uncertified and blocks execute.
4. **Maker-Checker invoice workflow** — create invoice record with encrypted handles + reference hash + E2EE attachment (strict base64, 12-byte IV, SHA-256, ≤ 5 MiB), approve, pay / atomic batch pay, cancel, vendor invoice listing.
5. **Compliance** — auditor registry (mirrors `VeyroComplianceACL`), auditor access grants per run/invoice, selective disclosure records (create/revoke by grantor, ≤ 365 days), auditor read-only views.
6. **Gas Station relayer** — SIWE-gated `tBNB` drip: checks `RELAYER_MIN_BALANCE_WEI`, per-wallet cooldown (`RELAYER_COOLDOWN_SECONDS`, enforced under `SELECT … FOR UPDATE`), UTC daily budget (`RELAYER_DAILY_BUDGET_WEI`), sends from `RELAYER_PRIVATE_KEY`, records `gas_drips` (`PENDING → SENT` / `FAILED`), hashes client IP, writes `GAS_DRIP_*` audit rows, and exposes status without leaking secrets.
7. **BSC Testnet indexer** — viem `getLogs` poller per configured contract (vault, invoice pay, ACL) with DB cursor, bounded block ranges, idempotent insert into `indexed_events`, and side-effect projection for `RunCreated`, `BudgetCertified`, `RunExecuted`, `RunCancelled`, `InvoiceCreated`, `InvoicePaid`, `InvoiceCancelled`, `AuditorAccessGranted`, `DisclosureGranted`, `DisclosureRevoked` and compliance `AuditorUpdated`.
8. **Audit log** — append-only write for every privileged action (create, submit, approve/reject, budget-check, certify, execute, cancel, pay, grant/revoke, auditor change, drip); never stores amounts — only handles, ids and metadata.
9. **OpenAPI** — every route documented in Swagger via Fastify schemas (`/docs`).

Hard rules for every module: Zod validation at the HTTP boundary; no SQL in controllers/services (repositories only); every repository query tenant-scoped; typed domain errors mapped centrally; every state change writes `audit_log`; never log request bodies that could contain PII/secrets (and amounts are never accepted as numbers in the first place).

---

## Frontend

The interim frontend lives in [`packages/web`](packages/web) (`@veyro/web`) and is **fully wired to the live `/api/v1` backend** — not mock screens. It builds the testable baseline for the teammate-owned final UI (which will add the in-browser Zama FHE SDK draft builder and wallet decryption).

- **Stack:** React 19, TypeScript 5.7, Vite 7, viem 2, custom **"Veyro Ledger"** design system (warm ivory `#F6F3EC`, ink navy `#0E1B2A`, emerald `#0B6B53`, amber `#C98A2B`, brick `#B4463A`; Sora headings + Manrope body; hash routing; responsive desktop + mobile).
- **Wallet-only auth (SIWE):** Browser wallets via EIP-6963 discovery / EIP-1193 fallback (with BSC Testnet chain switch/add), plus a **local test wallet** generated in the browser (`localStorage`) that signs real EIP-191/SIWE messages — no fake login, no passwords, no ERC-4337/Privy/paymaster.
- **Onboarding:** four steps — wallet connected → create workspace (name, country, base currency) → add approver / ops admin / employee / vendor / auditor → attach contracts (shared deployment one-click), request tBNB from Gas Station and see funding guidance. “Refresh my workspaces” supports wallets added by someone else.
- **Role-routed workspaces:**
  - **OWNER / APPROVER / OPS_ADMIN:** Command Center (live counts, active-run stepper, launch checklist, pending approvals, approved auditors), Payroll runs (filters, detail, submit, cancel, record budget check, certify the 1-bit proof, record execution, grant auditor access, selective-disclosure list + revoke), Invoices (status/vendor filters, detail, submit, cancel, record payment, batch pay, grant auditor access, disclosures, encrypted-attachment metadata), Employees & Vendors (create/edit with tax templates and WHT), Approvals inbox (approve/reject with note; maker-checked; auto-refresh), Team & roles, Compliance & access, Audit log (search + expandable metadata), Gas Station, Settings.
  - **WORKER:** My payslips (encrypted handles only; share one executed payslip as a time-boxed disclosure) and My disclosures (revoke granted).
  - **VENDOR:** My invoices (share one paid invoice as a disclosure) and My disclosures.
  - **AUDITOR:** read-only Auditor Console showing only granted payroll runs/invoices and disclosures shared with the auditor wallet.
- **Zero-plaintext UI:** amounts are rendered only as encrypted-handle lock pills and never sent to the app as numbers. Creating encrypted drafts requires in-browser FHE encryption, so the **New payroll run / New invoice** CTAs open an explainer in this interim build; lifecycle actions that record contract transactions accept the tx hash (bytes32) from the on-chain call. The final UI replaces those explainers with the encrypted draft builder.
- **Design reference:** Stitch project *Veyro — Confidential Payroll & B2B Payments* / design system *Veyro Ledger* (project `17004816404835263046`, system `assets/16074654504007833482`).
- See [`packages/web/README.md`](packages/web/README.md) for the page map, routes, environment variables and test notes.

---

## Local development

### Prerequisites

- Node.js ≥ 22 and npm
- Foundry (`forge`, `cast`) for contracts
- A PostgreSQL database (Neon or local) for the backend

```bash
git clone https://github.com/mhizer-fatai/veyro.git
cd veyro
npm install
```

### Contracts

```bash
cd packages/contracts
forge build
forge test -vv            # 33 tests, ~0.5s
forge test --gas-report
npm run export-abis       # writes packages/contracts/abis/*.json
```

Deploy to BNB Smart Chain Testnet (97):

```bash
export BSC_TESTNET_RPC_URL=https://data-seed-prebsc-2-s1.bnbchain.org:8545
export DEPLOYER_PRIVATE_KEY=0x...
# optional: export VEYRO_OWNER=0x...
# optional: export WRAPPER_REGISTRY=0x...  UNDERLYING_TOKEN_ADDRESS=0x...
forge script script/DeployVeyro.s.sol:DeployVeyro --rpc-url $BSC_TESTNET_RPC_URL --private-key $DEPLOYER_PRIVATE_KEY --broadcast
```

The script resolves the official `cUSDCMock` wrapper from the registry (reverts if missing/revoked) and writes the deployment manifest. See [`packages/contracts/README.md`](packages/contracts/README.md) for contract-level detail.

### Backend

```bash
cd packages/backend
cp .env.example .env       # fill DATABASE_URL, JWT_SECRET, contract addresses, relayer key
npm run migrate            # applies migrations/*.sql in order
npm run dev                # http://localhost:4000 · Swagger at /docs
npm test                   # 7 Vitest suites (42 tests) — PGlite in-memory, no DB needed
npm run typecheck
npm run build && npm start # production build (tsconfig.build.json, excludes tests)
```

From the repo root: `npm run backend:dev`, `npm run backend:test`, `npm run backend:build`.

### Web app (`@veyro/web`)

With the backend running on `http://127.0.0.1:4000`:

```bash
# from the repo root
npm run web:dev            # http://localhost:5173 (Vite proxy forwards /api → 127.0.0.1:4000)
npm run web:typecheck      # tsc --noEmit
npm run web:build          # production build → packages/web/dist
```

- Open `http://localhost:5173`, click **Connect wallet**, then **Create & sign in** (local test wallet) or pick an injected browser wallet on **BNB Smart Chain Testnet (chain 97)**.
- The backend SIWE defaults (`SIWE_DOMAIN=localhost:5173`, `SIWE_URI=http://localhost:5173`) match this dev origin. If you change the port, update both sides.
- Optional frontend env goes in `packages/web/.env` — copy `packages/web/.env.example`. No secrets belong in Vite env vars (all values are public addresses/config).
- Role-based test tip: open the app in separate browser profiles/incognito windows for each wallet you add (owner, approver, ops admin, employee, vendor, auditor). Employee/vendor/auditor access is created automatically when you add their wallet on onboarding or from the directory/compliance pages.

---

## Environment variables

All backend env vars are validated with Zod in `packages/backend/src/config/env.ts`. See `packages/backend/.env.example`.

| Variable | Default / example | Notes |
|---|---|---|
| `NODE_ENV` | `development` | `development` · `test` · `production` |
| `PORT` | `4000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `CORS_ORIGIN` | `*` | Comma-separated origins or `*` |
| `DATABASE_URL` | — | PostgreSQL/Neon connection string (required) |
| `JWT_SECRET` | — | ≥ 32 chars; HS256 signing key (required) |
| `JWT_TTL_SECONDS` | `28800` | Session token lifetime (8 h) |
| `SIWE_DOMAIN` | `localhost:5173` | Domain embedded in EIP-4361 message |
| `SIWE_URI` | `http://localhost:5173` | URI embedded in EIP-4361 message |
| `SIWE_NONCE_TTL_SECONDS` | `300` | Nonce lifetime |
| `CHAIN_ID` | `97` | BNB Smart Chain Testnet |
| `BSC_TESTNET_RPC_URL` | official BNB RPC | Must be a reliable RPC (public nodes can be flaky) |
| `PAYROLL_VAULT_ADDRESS` | `0xCb20…BE0` | From `deployments/97.json` |
| `INVOICE_PAY_ADDRESS` | `0x4F94…EF3` | From `deployments/97.json` |
| `COMPLIANCE_ACL_ADDRESS` | `0xe3a1…d964` | From `deployments/97.json` |
| `CONFIDENTIAL_TOKEN_ADDRESS` | `0xbD87…9e78` | Official `cUSDCMock` |
| `WRAPPER_REGISTRY_ADDRESS` | `0x84c5…Db43` | Zama Wrappers Registry |
| `UNDERLYING_TOKEN_ADDRESS` | `0xF468…24DC` | Official `USDCMock` underlying (testnet USDC faucet token) |
| `RELAYER_ENABLED` | `true` | Enable Gas Station |
| `RELAYER_PRIVATE_KEY` | — | Relayer wallet key — holds **only testnet tBNB**, never user funds |
| `RELAYER_DRIP_WEI` | `20000000000000000` | 0.02 tBNB per drip (default; lower for a bootstrap balance) |
| `RELAYER_MIN_BALANCE_WEI` | `5000000000000000` | Skip drip if wallet already ≥ 0.005 tBNB (default) |
| `RELAYER_DAILY_BUDGET_WEI` | `200000000000000000` | 0.2 tBNB UTC daily cap (default) |
| `RELAYER_COOLDOWN_SECONDS` | `86400` | One drip per wallet per 24 h |
| `INDEXER_ENABLED` | `false` | Start BSC event indexer poller |
| `INDEXER_POLL_MS` | `4000` | Poll interval |
| `INDEXER_START_BLOCK` | `0` | Initial block when no cursor exists |

Web env vars (`packages/web/.env`, optional — defaults in `packages/web/.env.example`): `VITE_API_BASE_URL` (`/api/v1`, proxied by Vite to `http://127.0.0.1:4000`), `VITE_CHAIN_ID` (`97`), `VITE_BSC_RPC_URL`, `VITE_EXPLORER_URL` (`https://testnet.bscscan.com`), `VITE_PAYROLL_VAULT_ADDRESS`, `VITE_INVOICE_PAY_ADDRESS`, `VITE_COMPLIANCE_ACL_ADDRESS`.

Contract env vars (`packages/contracts/.env`): `BSC_TESTNET_RPC_URL`, `DEPLOYER_PRIVATE_KEY`, optional `VEYRO_OWNER`, `WRAPPER_REGISTRY`, `UNDERLYING_TOKEN_ADDRESS`.

---

## Security model & invariants

1. **No plaintext monetary values on-chain** — every salary, tax, net pay and vendor amount is an `euint64` ciphertext handle. Calldata and events carry only handles.
2. **Zero-plaintext backend** — PostgreSQL stores workflow metadata, RBAC, directories, E2EE blobs and `bytes32` handles; no salary/invoice amount columns exist. API inputs for money are ciphertext handles, never numbers. Server logs never include amounts.
3. **1-bit public budget proof** — `withinBudget` is the only value made publicly decryptable; KMS signatures are verified on-chain by `FHE.checkSignatures`; forged proofs revert.
4. **ACL isolation** — payslip/invoice/escrow handles are `FHE.allow`-ed only to the relevant parties (employee/vendor, owner, approved auditors, disclosure viewers). Unauthorized user-decryption fails at the KMS/ACL layer.
5. **Maker-Checker separation** — operators (`OPS_ADMIN`) draft; the owner/CFO certifies and executes. Backend approvals add a second, auditable gate.
6. **Scoped auditor access** — only an owner-approved auditor (recorded in `VeyroComplianceACL`) can receive ACL grants; access is per run/invoice, not global.
7. **Time-boxed selective disclosure** — grants carry `expiresAt` (≤ 365 days), can be revoked by the grantor, and must pass `isDisclosureValid(grantId)`; the append-only ACL limitation is documented above.
8. **SIWE security** — single-use, address-bound, short-lived nonces; EIP-191 signature verification; short-lived HS256 JWTs.
9. **Relayer isolation** — the relayer wallet only holds testnet tBNB for gas; drips are SIWE-gated, cooldown- and budget-limited, and audited in `gas_drips`.
10. **Official tokens only** — production references only Zama-registry-verified wrappers; test fixtures live exclusively under `test/mocks/`.

---

## Build status

- [x] PRD & monorepo (`@veyro/contracts`, `@veyro/backend`, npm workspaces)
- [x] Smart contracts: `VeyroComplianceACL`, `VeyroPayrollVault`, `VeyroInvoicePay`
- [x] Foundry FHEVM test suite — **33/33 passing**
- [x] **Deployed to BNB Smart Chain Testnet (97)** — see `packages/contracts/deployments/97.json`
- [x] Backend scaffold: Fastify 5 + Zod env + Swagger `/docs` + pg pool + migration runner
- [x] Neon PostgreSQL provisioned; migrations `001_init.sql`, `002_relayer.sql`, `003_workflow.sql` applied
- [x] SIWE auth (`/auth/nonce`, `/auth/verify`, `/auth/me`) + JWT + `requireAuth`
- [x] Backend workflows (Phase 2): orgs & RBAC, directories, Maker-Checker payroll/invoice endpoints, approvals, compliance & disclosures, audit log, Gas Station relayer, viem indexer, OpenAPI — **42/42 backend tests passing**, `typecheck` + `build` green
- [x] Relayer wallet funded with bootstrap tBNB (`0x4F9f…0608`) — Gas Station live (0.00065 tBNB drip / 0.0034 tBNB daily budget while on bootstrap funds; top up from a faucet to restore the 0.02 / 0.2 defaults). After many demo drips the relayer can run dry: the UI shows a clear “relayer is underfunded” state and points to the BNB faucet.
- [x] **Interim web app (`@veyro/web`)** — Stitch "Veyro Ledger" design system, wallet-only SIWE (injected + local test wallet), onboarding, role dashboards, payroll & invoice lifecycles, maker-checker approvals, selective disclosures, auditor console, audit log, gas station, settings — wired to the live API; browser E2E across 7 personas (64 checks) green, desktop + mobile layouts verified
- [ ] Final UI polish + in-browser Zama FHE SDK encrypted draft builder & wallet decryption (teammate-owned design)
- [ ] Demo seed data, end-to-end BSC Testnet run, 3-min demo video, X launch post, final submission

---

## Quick map for AI agents & contributors

- **Read first:** this file → `packages/contracts/README.md` → `packages/backend/AAS-SKILL-STACK.md` → `packages/backend/migrations/001_init.sql`.
- **Source of truth for addresses:** `packages/contracts/deployments/97.json` (BSC Testnet 97). Never hardcode new addresses elsewhere; read from manifest/env.
- **Do not add plaintext money.** No numeric/NUMERIC columns for salaries, taxes or invoice totals; no `amount` fields in API request/response for confidential values — only `0x` + 64-hex ciphertext handles. Do not log PII or secrets.
- **Contract changes:** after editing Solidity, run `forge test` and `npm run export-abis` in `packages/contracts` so backend/UI ABIs stay in sync.
- **Backend conventions:** `routes` (HTTP only) → `controllers` (mapping) → `services` (business rules, transactions) → `repositories` (SQL, parameterized, `org_id`-scoped); Zod schemas at every boundary; every privileged action writes `audit_log`; add Vitest tests using `createHarness()` (`src/test/harness.ts`) — PGlite runs real migrations and `app.inject()` drives real routes.
- **Backend commands:** `npm --workspace @veyro/backend run migrate | test | typecheck | build | dev`.
- **Key on-chain→backend link:** event names/fields in `packages/contracts/src/*.sol` map to `indexed_events.event_name` / `payload` and tx hash columns in `payroll_runs` / `invoices` / `disclosure_grants`.
- **Test credentials:** never commit `.env` files; they are gitignored. `.env.example` shows the required keys.
