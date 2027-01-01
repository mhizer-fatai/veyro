# @veyro/backend

Zero-plaintext backend for **Veyro** — private payroll and B2B payments on BNB Smart Chain Testnet (97) with Zama FHEVM (ERC-7984).

**Status:** v2 simplified account model implemented (migration `004_simplify_accounts.sql` applied). `packages/web` is still the interim UI and is being migrated to this API next.

---

## Model in one minute

- **Two account types:** **Business** and **Employee**. There is no vendor, auditor or team-seat signup.
- A **Business** belongs to the wallet that created it (`organizations.created_by`). That owner performs every business action — no roles, no second approver.
- Every Business and Employee has a globally unique lowercase **`@username`** (3–30 chars, letters/digits/`.`/`_`/`-`, starts/ends alphanumeric) stored in the `usernames` registry.
  - **Business username** is chosen when the workspace is created. Other businesses add it as a business partner by typing that username.
  - **Employee username** is reserved by the business. Creation/reissue returns a 256-bit private invite token once (7-day expiry, single-use; only its SHA-256 hash is stored). The employee claims with username + invite token → wallet is bound to the employee record. A username alone cannot claim. Existing pending employees need the owner to issue a fresh invite after the invite migration.
- **Business partners (vendors)** are other Veyro Businesses, added by business username (`vendors.supplier_org_id`). No wallet address typing.
- **Bills** (`invoices`) are raised by the buyer business against a business partner record. Confirmed bills and their payment status also appear in the business partner's **Get paid** view (`/orgs/:orgId/get-paid`).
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
migrations/*        001_init, 003_workflow → … → 006_employee_claim_invites → 007_invoice_reference_salt → 008_solvency_certificates (filename order)
```

Hard rules kept throughout: no plaintext monetary amounts anywhere (ciphertext handles only, `CHAR(66)` `0x…` lowercase bytes32); every privileged action writes `audit_log` in the same transaction with metadata only; SIWE wallet authentication; wallet-only ownership checks; additive SQL migrations that also run under PGlite in tests.

### Data model changes in `004_simplify_accounts.sql`

| Change | Purpose |
|---|---|
| `organizations.username` (unique, NOT NULL) | Business username; backfilled `biz-<12hex>` for legacy rows |
| `employees.username` (unique, NOT NULL), `claimed_at`, `wallet_address` nullable | Add by username, bind wallet on claim; legacy rows backfilled `emp-<12hex>` |
| `usernames` registry (`username PK, account_type, claimed_by, claimed_at, created_at`) | One global namespace for BUSINESS + EMPLOYEE usernames |
| `vendors.supplier_org_id`, `wallet_address` nullable | Business partners are other Veyro businesses; legacy rows best-effort backfilled |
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
| `PATCH` | `/orgs/:orgId` | Owner only: `name`, `username`, `countryCode`, `kybStatus`, `baseCurrency`, `payrollVaultAddress`, `invoicePayAddress`; renaming also updates the username registry and business partner display names |

### Employees (by username)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/orgs/:orgId/employees` | Filters: `status`, `search` (username, name, wallet, email), `limit`, `offset` |
| `POST` | `/orgs/:orgId/employees` | `{ username, fullName, email?, countryCode?, taxId?, department?, taxTemplateCode?, taxBps }` → 201 `{ employee, invite: { token, expiresAt } }`; claim status `PENDING_CLAIM`, no wallet. The plaintext invite token is returned once and never stored. |
| `POST` | `/orgs/:orgId/employees/:employeeId/claim-invite` | Owner only: issue/reissue a private invite; revokes every earlier unused invite for that employee. 409 if already claimed or inactive. |
| `GET` | `/orgs/:orgId/employees/:employeeId` | Includes `username`, `claimStatus` (`PENDING_CLAIM`/`CLAIMED`), nullable `walletAddress`, `claimedAt` |
| `PATCH` | `/orgs/:orgId/employees/:employeeId` | Edit fields; `username` editable only while pending (409 once claimed) |
| `POST` | `/orgs/:orgId/employees/:employeeId/release-claim` | Unlinks the wallet, releases the username claim → back to `PENDING_CLAIM` |

### Claims (authenticated wallet)

| Method | Path | Notes |
|---|---|---|
| `POST` | `/claims/employee` | `{ username, inviteToken }` → `{ employee, organization }`. Rate-limited (10/minute by default). Errors: `404 claim_not_found`, `409 claim_wrong_type`, `409 claim_already_claimed`, `403 claim_invite_invalid` for missing/wrong/expired/revoked/consumed invite, `409 conflict` when inactive. Idempotent for the same already-claimed wallet (token no longer required on retry). |

### Business partners (other Veyro businesses)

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
| `POST` | `/orgs/:orgId/payroll-runs/:runId/solvency-check` | `{ txHash }` on a CERTIFIED run; records requestSolvencyCheck tx |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/certify-solvency` | `{ passed, txHash }`; records the 1-bit solvency outcome (false may be superseded after funding) |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/execute` | `{ txHash, taxEscrowHandle?, totalNetHandle?, totalTaxHandle? }`; CERTIFIED → EXECUTED |
| `POST` | `/orgs/:orgId/payroll-runs/:runId/cancel` | `{ txHash? }` from DRAFT / PENDING_BUDGET_CHECK / CERTIFIED |
| `GET` | `/orgs/:orgId/payroll-runs/:runId/payslips/:position` | Single payslip (handles only) |

### Bills (outbound B2B bills)

| Method | Path | Notes |
|---|---|---|
| `POST` | `/orgs/:orgId/invoices` | `{ onchainInvoiceId, referenceHash, referenceSalt?, invoiceNumber, vendorId, poNumber?, dueDate?, whtBps?, amountHandle?, whtHandle?, netHandle?, txHashCreated?, attachment? }` → 201 DRAFT; active business partner required; WHT defaults from business partner |
| `GET` | `/orgs/:orgId/invoices` | Filter `status` = DRAFT / APPROVED / PAID / CANCELLED, `vendorId`; pagination |
| `POST` | `/orgs/:orgId/invoices/batch-pay` | `{ invoiceIds, txHash }` — all must be APPROVED; atomic |
| `GET` | `/orgs/:orgId/invoices/:invoiceId` | Includes E2EE `attachment` blob if present |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/confirm` | DRAFT → APPROVED ("Ready to pay"), sets `confirmedBy` |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/solvency-check` | `{ txHash }` on an APPROVED bill; records requestSolvencyCheck tx |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/certify-solvency` | `{ passed, txHash }`; records the 1-bit solvency outcome |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/pay` | `{ txHash }`; APPROVED → PAID |
| `POST` | `/orgs/:orgId/invoices/:invoiceId/cancel` | `{ txHash? }` from DRAFT / APPROVED |

### Get paid (payee side of the same bills)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/orgs/:orgId/get-paid` | Incoming bills where `vendors.supplier_org_id = :orgId`; only `APPROVED`, `PAID`, `CANCELLED` are visible (buyer drafts stay private). Returns `{ items, total, summary: { awaitingPayment, paid }, limit, offset }`; supports `status`, pagination |
| `GET` | `/orgs/:orgId/get-paid/:invoiceId` | One incoming bill, read-only |

Each incoming item is the invoice plus `buyerOrgName`, `buyerOrgUsername`, `buyerInvoicePayAddress` (the buyer's own bills vault, where the encrypted handles live) and `buyerInvoicePayCreatedBlock` (the block that vault was created in, from `vault_registry`; lets the app scan the buyer's vault from there).

### Me (authenticated wallet)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/me/payslips` | Executed (`EXECUTED`) payslips addressed to the wallet; `{ items }` with run summary (`orgName`, label, period, executedAt) |
| `GET` | `/me/employee` | Employments linked to the wallet `{ items: [{ employeeId, orgId, orgName, username, fullName, status, claimedAt, payrollVaultAddress, payrollVaultCreatedBlock }] }`; `payrollVaultAddress` is the employer's own payroll vault (null until the employer creates its vaults) and `payrollVaultCreatedBlock` its creation block from `vault_registry` |

### Health and docs

Unchanged: `GET /health`, `GET /health/db`, Swagger UI at `/docs`.

### Public (no account)

| Method | Path | Notes |
|---|---|---|
| `GET` | `/public/vaults/:address/blocks` | `{ address, blocks: [..] }`: block numbers where the indexer has stored events for that vault, oldest first (max 500). Public chain facts only. The web app asks for them lazily when a public RPC reports that old logs were pruned, then reads only those blocks instead of searching thousands — the difference between ~7 s and under a second on an old vault. An unknown or malformed address returns `blocks: []`. |

### Error envelope

`{ error, message, details? }`. Existing codes: `bad_request` 400, `unauthorized` 401, `forbidden` 403, `not_found` 404, `conflict` 409, `rate_limited` 429, `service_unavailable` 503, `upstream_error` 502, `internal_error` 500. New v2 codes: `username_taken` 409, `claim_not_found` 404, `claim_wrong_type` 409 (`details.accountType`), `claim_already_claimed` 409, `claim_invite_invalid` 403, `business_not_found` 404.

### On-chain verification (always on)

Workflow states only advance after the submitted transaction is checked against BNB Smart Chain — receipt `status === "success"`, and an event emitted by the business's **own** vault with the expected on-chain id:

| Action | Event required on the business's vault | Values taken from the event |
|---|---|---|
| `POST …/payroll-runs` with `txHashCreated` | `RunCreated(runId)` | total gross/tax/net + within-budget handles |
| `POST …/payroll-runs/:id/budget-check` | `BudgetCheckRequested(runId)` | `withinBudgetHandle` |
| `POST …/payroll-runs/:id/certify` | `BudgetCertified(runId, passed)` with the same `passed` | (answer must match) |
| `POST …/payroll-runs/:id/solvency-check` / `certify-solvency` | `SolvencyCheckRequested(runId)` / `SolvencyCertified(runId, passed)` with the same `passed` | solvency outcome + tx hashes (also projected by the indexer) |
| `POST …/payroll-runs/:id/execute` | `RunExecuted(runId)` | executed handles, `executedAt` |
| `POST …/payroll-runs/:id/cancel` with `txHash` | `RunCancelled(runId)` | — (a draft cancelled before any chain tx needs no hash) |
| `POST …/invoices` with `txHashCreated` | `InvoiceCreated(invoiceId)` | amount / WHT / net handles |
| `POST …/invoices/:id/pay` and `POST …/invoices/batch-pay` | `InvoicePaid(invoiceId)` for the invoice / **every** invoice in the batch | handles, `paidAt`; batch is atomic — one missing proof → 400, nothing changes |
| `POST …/invoices/:id/cancel` with `txHash` | `InvoiceCancelled(invoiceId)` | — |

Implementation: `services/chain-verifier.ts` (viem receipt + decoded vault logs) and `services/vault-address.ts`. The expected vault is the `vault_registry` row for the org (chain-derived) when present, otherwise the owner-attested address saved on the organization; if both exist they must agree. A missing/failed/other-contract/mismatched transaction is `400 bad_request`; an RPC outage is `502 upstream_error`. If the business has no vault yet, verification refuses with "create your vaults first". Tests inject a scripted verifier (`harness.ts` defaults to a permissive fake); `chain-verification.test.ts` covers both refusal and acceptance, and that client-posted handles are ignored once a verified submit exists. In the running server the real viem verifier is always used — there is no switch to turn it off.

### Indexer (always on)

`services/indexer.ts` watches `VeyroVaults` from its deployment block (`src/config/deployment.ts` → `VEYRO_VAULTS`, the live BSC Testnet deployment in `packages/contracts/deployments/97.json`). Each `BusinessVaultsCreated(owner, payrollVault, invoicePay, timestamp)` event:

1. records both vaults in `vault_registry` (migration `005`), linked to the business created by `owner` (`organizations.created_by → users.wallet_address`);
2. updates `organizations.payroll_vault_address` / `invoice_pay_address` from the chain (source of truth);
3. adds both vaults to the watch list, each with its own cursor (`payrollVault:<address>`, `invoicePay:<address>`).

Vault events are applied only to records of the business that owns the vault: a registered vault not yet linked to a business (or linked to a different business) can never change someone else's run or bill. Events are idempotent in `indexed_events`; each contract is walked in bounded chunks (`maxBlockRange`, default 9,999 — the widest `eth_getLogs` range public BSC Testnet RPCs accept). Public RPCs have gaps where a single block's history is pruned: a range covering one is split in half until the pruned block is isolated and skipped (`getLogsSplittingGaps`), so the cursor moves past it instead of the indexer stalling on the same range every tick.

`GET /orgs`, `GET /orgs/:orgId`, `POST /orgs` and `PATCH /orgs/:orgId` also return `payrollVaultCreatedBlock` and `invoicePayCreatedBlock` (from `vault_registry`), so the web app can start reading a vault's logs at its creation block instead of scanning the whole chain history.

## Local development

```bash
cp .env.example .env    # secrets only: DATABASE_URL, JWT_SECRET (+ optional RPC)
npm run migrate         # applies 001 → 005
npm run dev             # http://localhost:4000 · Swagger /docs  (indexer and verifier always run)
npm test                # 8 Vitest suites, 53 tests (PGlite in-memory, no DB needed)
npm run typecheck
npm run build
npm run start:deploy    # production start: applies pending migrations, then runs dist/index.js
```

Root shortcuts: `npm run backend:dev`, `npm run backend:test`, `npm run backend:build`.

### Production (Render)

`render.yaml` at the repo root describes the Render web service: `npm ci --include=dev && npm run backend:build`, then `npm --workspace @veyro/backend run start:deploy`, health check `/api/v1/health`. **Environment variables are secrets only:** `DATABASE_URL`, `JWT_SECRET`, and `BSC_TESTNET_RPC_URL` (optional — fallback RPC such as Alchemy, tried automatically when the public RPC fails). Everything else lives in `src/config/deployment.ts`: chain id, RPC default, VeyroVaults address + start block, token addresses, `WEB_ORIGIN` (the only website allowed to call the API from a browser and the origin SIWE messages are written for — Render sets `RENDER_EXTERNAL_URL`, which switches the backend to that public origin; locally `http://localhost:5173`, `127.0.0.1` and LAN addresses are used), JWT/nonce lifetimes and indexer poll interval. Fastify always trusts the host's proxy header (`trustProxy`) so the per-address rate limits on sign-in see the real client address. The full walkthrough (Neon, Render, Netlify, Privy + Pimlico, troubleshooting) is in [`../../DEPLOYMENT.md`](../../DEPLOYMENT.md).

### Test coverage after v2

- `orgs-directories.test.ts` — auth/error envelope, business username creation/uniqueness/rename, **idempotent signup retry by the same owner** (returns the same business; another wallet still gets `username_taken`), owner-only guards, retired routes 404, employee add/private-invite claim (hash-at-rest, wrong/expired/reissued/consumed token rejection)/release, business partner lookup by business username, business partner rename sync, audit metadata assertions, employer `payrollVaultAddress` and vault creation blocks on `/me/employee`.
- `payroll.test.ts` — draft creation from handles + claimed employees, unclaimed/inactive/foreign employee rejection, single-owner lifecycle, failed 1-bit proof handling, cancellation, listing/pagination, executed-payslip portal visibility.
- `invoices.test.ts` — bill drafts & WHT defaults, E2EE attachment validation, confirm/pay, atomic batch settlement, cancellation rules, Get paid visibility/summary/isolation (incl. `buyerInvoicePayAddress` and its creation block), bidirectional B2B.
- `chain-verification.test.ts` — scripted on-chain verifier: unverifiable hashes rejected without state change, verified events accepted, handles/timestamps taken from chain events, certify answer mismatch rejected, missing vault refused, batch atomicity, verified create/cancel.
- `indexer.test.ts` — payroll + invoice log projection, idempotent replay, bounded chunks, polling/RPC-failure survival, **vault discovery** from `BusinessVaultsCreated` (registry rows + org sync + dynamic per-vault indexing + per-vault cursors), cross-business event isolation, and indexing events on both sides of a pruned block gap without stalling the cursor.
- `auth/auth.test.ts`, `app.test.ts` — sign-in, CORS, health, docs and the error envelope.

## Notes / deferred

- **Frontend:** `packages/web` now follows the two-account model and works with each business's own vaults issued by `VeyroVaults` on BSC Testnet (97). Links to a run or bill carry `?vault=` / `?bills=` so anyone they are shared with opens the right contracts. `GET /me/employee` also returns the employer's `payrollVaultAddress`, and `GET /orgs/:orgId/get-paid` returns `buyerInvoicePayAddress`, so employees and business partners can read and decrypt their own records on the right contracts.
- **On-chain contracts:** v2 — `VeyroVaults` (factory-like issuer, no admin) plus per-business `VeyroPayrollVault` and `VeyroInvoicePay`; auditors, disclosures and operators are gone. See `packages/contracts/SPEC.md`.
- **Hosting:** live on Neon (database), Render (backend) and Netlify (website) — see the root README and `DEPLOYMENT.md`.
- **Network fees:** the web app signs in through Privy with a passkey only. The passkey creates a Privy embedded wallet whose transactions are EIP-7702 user operations sponsored by Pimlico on BNB testnet, so it needs no test BNB. The backend never sends tBNB and holds no gas key.
- **PDF export** (accountant pack) is a future backend addition, not implemented.
