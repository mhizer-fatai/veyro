# @veyro/backend

Zero-plaintext backend for **Veyro** — private payroll and B2B payments on BNB Smart Chain Testnet (97) with Zama FHEVM (ERC-7984).

**Status:** v2 simplified account model implemented (migration `004_simplify_accounts.sql` applied). `packages/web` is still the interim UI and is being migrated to this API next.

---

## Model in one minute

- **Two account types:** **Business** and **Employee**. There is no vendor, auditor or team-seat signup.
- A **Business** belongs to the wallet that created it (`organizations.created_by`). That owner performs every business action — no roles, no second approver.
- Every Business and Employee has a globally unique lowercase **`@username`** (3–30 chars, letters/digits/`.`/`_`/`-`, starts/ends alphanumeric) stored in the `usernames` registry.
  - **Business username** is chosen when the workspace is created. Other businesses add it as a supplier by typing that username.
  - **Employee username** is reserved by the business. The employee claims it with their wallet → wallet is bound to the employee record.
- **Suppliers (vendors)** are other Veyro Businesses, added by business username (`vendors.supplier_org_id`). No wallet address typing.
- **Bills** (`invoices`) are raised by the buyer business against a supplier record. Confirmed bills and their payment status also appear in the supplier's **Get paid** view (`/orgs/:orgId/get-paid`).
- **Single-owner Review & confirm:** no approvals table or approvals inbox.
  - Payroll: `DRAFT → confirm → PENDING_BUDGET_CHECK → certify(true) → CERTIFIED → execute → EXECUTED` (or `CANCEL` before execution).
  - Bill: `DRAFT → confirm → APPROVED ("Ready to pay") → pay → PAID` (or `CANCEL` while DRAFT/APPROVED).
- **Retired:** `org_members`, roles (OWNER/APPROVER/OPS_ADMIN/WORKER/VENDOR/AUDITOR), approvals, auditor registry, auditor access grants, selective disclosures and their routes/tests. The internal append-only `audit_log` is still written for every privileged action (metadata only — never amounts) but is not exposed as an API route.

## Architecture

```
src/routes/*        Fastify route registration + Zod parsing → controllers (HTTP surface only)
src/controllers/*   Request/response mapping; no SQL
src/services/*      Business rules, guards, transactions; no HTTP objects
src/repositories/*  All SQL, parameterized, tenant-scoped by org_id
src/middleware/*    requireOrgOwner(db) — caller must be organizations.created_by
src/schemas/*       Zod request schemas (single source of input validation)
migrations/*        001_init → 002_relayer → 003_workflow → 004_simplify_accounts
```

Hard rules kept throughout: no plaintext monetary amounts anywhere (ciphertext handles only, `CHAR(66)` `0x…` lowercase bytes32); every privileged action writes `audit_log` in the same transaction with metadata only; SIWE wallet authentication; wallet-only ownership checks; additive SQL migrations that also run under PGlite in tests.

### Data model changes in `004_simplify_accounts.sql`

| Change | Purpose |
|---|---|
| `organizations.username` (unique, NOT NULL) | Business username; backfilled `biz-<12hex>` for legacy rows |
| `employees.username` (unique, NOT NULL), `claimed_at`, `wallet_address` nullable | Add by username, bind wallet on claim; legacy rows backfilled `emp-<12hex>` |
| `usernames` registry (`username PK, account_type, claimed_by, claimed_at, created_at`) | One global namespace for BUSINESS + EMPLOYEE usernames |
| `vendors.supplier_org_id`, `wallet_address` nullable | Suppliers are other Veyro businesses; legacy rows best-effort backfilled |
| `confirmed_by` (was `approved_by`) on `payroll_runs` and `invoices` | Owner's single confirmation |
| Legacy `AWAITING_APPROVAL` / `PENDING_APPROVAL` rows reset to `DRAFT` | No second approver in the new flow |
| Dropped: `approvals`, `auditor_access_grants`, `disclosure_grants`, `compliance_auditors`, `org_members` | Retired product surfaces |

The PostgreSQL enum types keep their old values (dropping enum values is not additive); the API and Zod schemas only accept active statuses.

## API (prefix `/api/v1`)

Auth: `Bearer` JWT from SIWE (`GET /auth/nonce?address=`, `POST /auth/verify`, `GET /auth/me`). Org-scoped routes require the authenticated wallet to be the **owner** of `:orgId` (`requireOrgOwner`).

### Business workspaces

| Method | Path | Notes |
|---|---|---|
| `POST` | `/orgs` | `{ name, username, countryCode?, baseCurrency? }` → 201 `{ organization }`; reserves the business username |
| `GET` | `/orgs` | Owned businesses `{ organizations }` |
| `GET` | `/orgs/:orgId` | Owner only |
| `PATCH` | `/orgs/:orgId` | Owner only: `name`, `username`, `countryCode`, `kybStatus`, `baseCurrency`, `payrollVaultAddress`, `invoicePayAddress`; renaming also updates the username registry and supplier display names |

### Employees (by username)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/orgs/:orgId/employees` | Filters: `status`, `search` (username, name, wallet, email), `limit`, `offset` |
| `POST` | `/orgs/:orgId/employees` | `{ username, fullName, email?, countryCode?, taxId?, department?, taxTemplateCode?, taxBps }` → 201; claim status `PENDING_CLAIM`, no wallet |
| `GET` | `/orgs/:orgId/employees/:employeeId` | Includes `username`, `claimStatus` (`PENDING_CLAIM`/`CLAIMED`), nullable `walletAddress`, `claimedAt` |
| `PATCH` | `/orgs/:orgId/employees/:employeeId` | Edit fields; `username` editable only while pending (409 once claimed) |
| `POST` | `/orgs/:orgId/employees/:employeeId/release-claim` | Unlinks the wallet, releases the username claim → back to `PENDING_CLAIM` |

### Claims (authenticated wallet)

| Method | Path | Notes |
|---|---|---|
| `POST` | `/claims/employee` | `{ username }` → `{ employee, organization }`. Errors: `404 claim_not_found`, `409 claim_wrong_type` (e.g. a business handle, with `details.accountType`), `409 claim_already_claimed`, `409 conflict` when the employee record is inactive. Idempotent for the same wallet. |

### Suppliers (other Veyro businesses)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/orgs/:orgId/vendors` | Filters: `status`, `search`, pagination. Returned vendor includes `supplierOrgId`, `businessUsername`, `legalName`, `walletAddress`, terms |
| `POST` | `/orgs/:orgId/vendors` | `{ businessUsername, whtBps?, paymentTermsDays?, contactEmail? }` → 201; finds the business by username (`404 business_not_found`), rejects own business (400) and duplicates (409) |
| `GET` | `/orgs/:orgId/vendors/:vendorId` | |
| `PATCH` | `/orgs/:orgId/vendors/:vendorId` | `{ whtBps?, paymentTermsDays?, contactEmail?, status? }` |

### Payroll

| Method | Path | Notes |
|---|---|---|
| `POST` | `/orgs/:orgId/payroll-runs` | `{ onchainRunId, label, periodStart?, periodEnd?, txHashCreated?, totalGrossHandle?, totalTaxHandle?, totalNetHandle?, withinBudgetHandle?, payslips: [{ employeeId, grossHandle, taxHandle, netHandle }] }` — wallet + tax rate are derived from the employee; unclaimed (409) / inactive (400) / foreign (404) employees rejected |
| `GET` | `/orgs/:orgId/payroll-runs` | Filter `status` = DRAFT / PENDING_BUDGET_CHECK / CERTIFIED / EXECUTED / CANCELLED; pagination |
| `GET` | `/orgs/:orgId/payroll-runs/:runId` | `{ run, payslips }` |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/confirm` | DRAFT → PENDING_BUDGET_CHECK, sets `confirmedBy` (owner's Review & confirm) |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/budget-check` | `{ txHash }` on a confirmed run; records request tx |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/certify` | `{ passed, txHash, withinBudgetHandle? }`; `passed: true` → CERTIFIED, `false` keeps PENDING_BUDGET_CHECK and blocks execution |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/execute` | `{ txHash, taxEscrowHandle?, totalNetHandle?, totalTaxHandle? }`; CERTIFIED → EXECUTED |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/cancel` | `{ txHash? }` from DRAFT / PENDING_BUDGET_CHECK / CERTIFIED |
| `GET` | `/orgs/:orgId/payroll-runs/:runId/payslips/:position` | Single payslip (handles only) |

### Bills (outbound supplier invoices)

| Method | Path | Notes |
|---|---|---|
| `POST` | `/orgs/:orgId/invoices` | `{ onchainInvoiceId, referenceHash, invoiceNumber, vendorId, poNumber?, dueDate?, whtBps?, amountHandle?, whtHandle?, netHandle?, txHashCreated?, attachment? }` → 201 DRAFT; active supplier required; WHT defaults from supplier |
| `GET` | `/orgs/:orgId/invoices` | Filter `status` = DRAFT / APPROVED / PAID / CANCELLED, `vendorId`; pagination |
| `POST` | `/orgs/:orgId/invoices/batch-pay` | `{ invoiceIds, txHash }` — all must be APPROVED; atomic |
| `GET` | `/orgs/:orgId/invoices/:invoiceId` | Includes E2EE `attachment` blob if present |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/confirm` | DRAFT → APPROVED ("Ready to pay"), sets `confirmedBy` |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/pay` | `{ txHash }`; APPROVED → PAID |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/cancel` | `{ txHash? }` from DRAFT / APPROVED |

### Get paid (payee side of the same bills)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/orgs/:orgId/get-paid` | Incoming bills where `vendors.supplier_org_id = :orgId`; only `APPROVED`, `PAID`, `CANCELLED` are visible (buyer drafts stay private). Returns `{ items, total, summary: { awaitingPayment, paid }, limit, offset }`; supports `status`, pagination |
| `GET` | `/orgs/:orgId/get-paid/:invoiceId` | One incoming bill, read-only |

Each incoming item is the invoice plus `buyerOrgName`, `buyerOrgUsername` and `buyerInvoicePayAddress` (the buyer's own bills vault, where the encrypted handles live).

### Me (authenticated wallet)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/me/payslips` | Executed (`EXECUTED`) payslips addressed to the wallet; `{ items }` with run summary (`orgName`, label, period, executedAt) |
| `GET` | `/me/employee` | Employments linked to the wallet `{ items: [{ employeeId, orgId, orgName, username, fullName, status, claimedAt, payrollVaultAddress }] }`; `payrollVaultAddress` is the employer's own payroll vault (null until the employer creates its vaults) |

### Relayer / Gas Station, health, docs

Unchanged: `GET /health`, `GET /health/db`, `GET /relayer/status`, `POST /relayer/gas`, Swagger UI at `/docs`.

### Error envelope

`{ error, message, details? }`. Existing codes: `bad_request` 400, `unauthorized` 401, `forbidden` 403, `not_found` 404, `conflict` 409, `rate_limited` 429, `service_unavailable` / `relayer_underfunded` 503, `upstream_error` 502, `internal_error` 500. New v2 codes: `username_taken` 409, `claim_not_found` 404, `claim_wrong_type` 409 (`details.accountType`), `claim_already_claimed` 409, `business_not_found` 404.

## Local development

```bash
cp .env.example .env    # DATABASE_URL, JWT_SECRET, contract addresses, relayer config
npm run migrate         # applies 001 → 004 (004 already applied on the shared dev DB)
npm run dev             # http://localhost:4000 · Swagger /docs
npm test                # 7 Vitest suites, 38 tests (PGlite in-memory, no DB needed)
npm run typecheck
npm run build
```

Root shortcuts: `npm run backend:dev`, `npm run backend:test`, `npm run backend:build`.

### Test coverage after v2

- `orgs-directories.test.ts` — auth/error envelope, business username creation/uniqueness/rename, owner-only guards, retired routes 404, employee add/claim/release, supplier lookup by business username, supplier rename sync, audit metadata assertions.
- `payroll.test.ts` — draft creation from handles + claimed employees, unclaimed/inactive/foreign employee rejection, single-owner lifecycle, failed 1-bit proof handling, cancellation, listing/pagination, executed-payslip portal visibility.
- `invoices.test.ts` — bill drafts & WHT defaults, E2EE attachment validation, confirm/pay, atomic batch settlement, cancellation rules, Get paid visibility/summary/isolation, bidirectional B2B (a business acting as another business's supplier).
- `indexer.test.ts` — payroll + invoice log projection (no compliance/auditor/disclosure events), idempotent replay, bounded chunks, polling/RPC-failure survival.
- `relayer.test.ts`, `auth/auth.test.ts`, `app.test.ts` — unchanged and passing.

## Notes / deferred

- **Frontend:** `packages/web` now follows the two-account model and works with each business's own vaults issued by `VeyroVaults` on BSC Testnet (97). Links to a run or bill carry `?vault=` / `?bills=` so anyone they are shared with opens the right contracts. `GET /me/employee` also returns the employer's `payrollVaultAddress`, and `GET /orgs/:orgId/get-paid` returns `buyerInvoicePayAddress`, so employees and suppliers can read and decrypt their own records on the right contracts.
- **On-chain contracts:** v2 — `VeyroVaults` (factory-like issuer, no admin) plus per-business `VeyroPayrollVault` and `VeyroInvoicePay`; auditors, disclosures and operators are gone. See `packages/contracts/SPEC.md`.
- **Indexer:** `services/indexer.ts` still reads the env-configured addresses; matching `BusinessVaultsCreated` and each org's vaults, and verifying submitted transaction hashes before state changes, is the next backend step.
- **PDF export** (accountant pack) is a future backend addition, not implemented.
