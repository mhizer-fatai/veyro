# Veyro

**Confidential payroll and B2B payments for African businesses — on BNB Smart Chain with Zama FHEVM (ERC-7984).**

Repository: [`mhizer-fatai/veyro`](https://github.com/mhizer-fatai/veyro)

> Counterparty wallets, timestamps and settlement events are **public and verifiable** on BNB Smart Chain.
> Salaries, invoice totals, vault balances, budgets and withheld tax stay **encrypted end-to-end** with Zama FHEVM — readable only by the business that owns the vault and the individual employee or business partner paid from it.

---

## What Veyro is

Veyro gives a business two private money pots of its own on-chain:

- a **payroll vault** — pay employees without publishing what anyone earns;
- a **bills vault** — pay business partners without publishing what anything costs.

The maths happens on encrypted numbers. The business types salaries and invoice amounts in the browser; the Zama SDK encrypts them on the device before anything is sent. The smart contracts compute withholding tax, net pay, totals, budget checks and settlements **homomorphically** — they never see the amounts. The server never receives an amount either; it keeps only names, usernames, dates and ciphertext references.

**Start with a passkey — no fees to worry about.** There is no extension to install and no seed phrase to write down. **Continue with a passkey** (fingerprint, Face ID or device PIN) signs the person in through **Privy**, which creates a Privy embedded wallet (its key is held by Privy, not in the browser). People with an existing browser wallet can connect that instead and keep their account. Network fees on BNB testnet are sponsored by **Pimlico**: the first write signs one EIP-7702 delegation, and every call after that is a user operation whose gas the paymaster pays. The passkey wallet never needs test BNB, while keeping one ordinary EVM address for sign-in (SIWE), decryption permits and payments.

There are exactly **two account types**:

| Account | What it does |
|---|---|
| **Business** | Creates its own payroll vault + bills vault in one wallet confirmation, adds people by `@username`, runs encrypted payroll (review & confirm → encrypted budget check → pay), records and pays B2B bills (single or batch), and gets paid by other businesses through its business `@username`. |
| **Employee** | Claims the `@username` their employer reserved using a private, single-use invite link (7-day expiry), binds their own wallet, and unlocks only their own payslips. A username alone is not enough to claim. |

A business pays business partners by **business `@username`** — a business partner is another Veyro business, so the same app is both accounts-payable and "Get paid" for the other side. One wallet can be a Business and an Employee of another business.

---

## Live on BNB Smart Chain Testnet (Chain ID 97)

**Live app:** [**veyro-payroll.netlify.app**](https://veyro-payroll.netlify.app) · **API:** [veyro-0o0p.onrender.com](https://veyro-0o0p.onrender.com/api/v1/health) ([Swagger docs](https://veyro-0o0p.onrender.com/docs)) · **code:** [github.com/mhizer-fatai/veyro](https://github.com/mhizer-fatai/veyro)

> Hosted on free plans — Netlify (website), Render (backend), Neon (database). Render sleeps after 15 minutes without traffic, so the first request may take 30–60 s to wake; the cached page shows meanwhile.

| What | Address / value |
|---|---|
| **`VeyroVaults`** — issues each business's vault pair | [`0x663e397e532691b742774613340adf370fd0890c`](https://testnet.bscscan.com/address/0x663e397e532691b742774613340adf370fd0890c) |
| Deployment tx | `0x05128bf4c21268a72d0f013b9631ccfe50b562127ace8aeaac738f7f73555c76` (block 150966126) |
| **`cUSDCMock`** — Zama-registry-verified ERC-7984 token | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |
| Underlying `USDCMock` (test USDC) | `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` |
| Zama Wrappers Registry (source of truth for the token) | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` |

**Showcase business `@acmelagos`** — *Acme Lagos Ltd*, created by business wallet `0xb43012e0…a75B` through the app's signup in the live test — has its own vaults (created in block `151355006`, tx `0x3f7acdd38dc1ffb2389dd30b15fd3f4b1f584cc314dad13bc435d588d6e6f81f`):

| Vault | Address |
|---|---|
| Payroll vault | [`0x992fe400609b985f10599f4b1843a464d3c07406`](https://testnet.bscscan.com/address/0x992fe400609b985f10599f4b1843a464d3c07406) |
| Bills vault | [`0x5672f7be85df5ce529674a2d56f92b823cd531c3`](https://testnet.bscscan.com/address/0x5672f7be85df5ce529674a2d56f92b823cd531c3) |

Its directory holds two employees — `@ada` (Ada Obi) and `@bob` (Bob Eze) — and one business partner, `@lagoscloud` (Lagos Cloud Hosting Ltd, 5% withholding).

A complete flow has run on this business through the real web app (headless browser + injected wallet, real signatures and transactions, no failed requests in the run log):

- new wallet → SIWE → **Create business** → one wallet confirmation deployed both vaults → minted test USDC → wrapped to cUSDCMock → unlocked amounts (Zama permit) → sent encrypted deposits to both vaults (900.00 payroll, 150.00 bills);
- set an encrypted budget cap → created a **2-person payroll with encrypted gross salaries** (`Payroll 3523w`: Ada 500.00, Bob 300.00) → review & confirm → `requestBudgetCheck` → public decryption of the 1-bit proof → `certifyBudget` → `executePayrollRun` ([tx `0xe369…b2d8`](https://testnet.bscscan.com/tx/0xe36916459425f40242078dca669ac60ad56fb66d1f67ae74a468e6898497b2d8)) → both employees paid, tax held in the encrypted escrow;
- created a **B2B bill with an encrypted total** (`INV-3523w`, 150.00) → confirmed → paid from the bills vault ([tx `0x2d37…d5d8`](https://testnet.bscscan.com/tx/0x2d375b7ea15d7bf5d1423fb040f28058dbcb1ba2b339123251fb096dee14d5d8)) → `@lagoscloud` saw it as **PAID** under Get paid and decrypted its own net amount;
- `@ada` signed in with her own wallet and **unlocked her payslip on the employer's vault** (gross 500.00 − tax 35.00 = net 465.00); Bob's net 279.00 (tax 21.00); the business partner's net was 142.50 with 7.50 withheld.

The backend's indexer discovered the business's vaults from `BusinessVaultsCreated` on its next poll, registered them, synced the business record and projected all 8 vault events (6 payroll, 2 bills); the backend's verifier checks submitted transaction hashes against the chain before any state advances.

> Live since 30 Dec 2026: backend on Render, website on Netlify, database on Neon.

---

## How it works

### 1. A business gets its own vaults
`VeyroVaults.createBusinessVaults()` deploys one `VeyroPayrollVault` and one `VeyroInvoicePay`, both owned by the calling business wallet. One pair per wallet, public registry (`payrollVaultOf` / `invoicePayOf`), no admin. Creating a business in the app asks for this single wallet confirmation and saves the two addresses on the business record.

### 2. Confidential payroll
1. The business converts test USDC to cUSDCMock (Zama's verified wrapper) and sends an **encrypted deposit** to its payroll vault: `confidentialTransferAndCall(vault, encryptedAmount, inputProof, "")`.
2. The owner sets an **encrypted per-run budget cap**: `vault.setBudgetCap(cap, proof)`.
3. In the browser the Zama SDK encrypts every gross salary on-device, then `createPayrollRun(runId, label, employees[], encryptedGross[], taxBps[], inputProof)` runs on-chain:
   `tax = floor(gross × taxBps / 10 000)`, `net = gross − tax`, totals by `FHE.add`, and `withinBudget = grossTotal ≤ budgetCap`.
4. The owner confirms the run in the app (**Review & confirm** — server record, single owner, no second approver), then calls `requestBudgetCheck(runId)`. The 1-bit `withinBudget` result becomes publicly decryptable.
5. Zama's public decryption returns `(passed, decryptionProof)`; `certifyBudget(runId, passed, proof)` verifies the KMS signature on-chain (`FHE.checkSignatures`). A wrong or forged proof reverts; a failed 1-bit result can never execute and can only be cancelled.
6. `executePayrollRun(runId)` sends each employee their encrypted net pay via ERC-7984 `confidentialTransfer` and adds the withheld tax to the encrypted tax escrow.
7. Employees sign in, unlock with one permit signature and decrypt only their own payslips. Nobody else (not even other employees) can read them.

### 3. Confidential bills + Get paid
1. The business adds another Veyro business as a business partner by its **business `@username`**.
2. It sends an encrypted deposit to its bills vault (`confidentialTransfer`).
3. The bill total is encrypted in the browser; `createInvoice(invoiceId, referenceHash, vendorWallet, whtBps, encryptedAmount, inputProof)` splits amount → WHT + net homomorphically. `referenceHash` is a **salted commitment** to vendor wallet + invoice number + due date; the random salt stays in the private backend record and is never returned by invoice APIs.
4. The owner reviews & confirms the bill in the app, then pays one (`payInvoice`) or up to 10 at once (`payInvoiceBatch`; status changes are atomic — any non-payable invoice reverts the whole batch).
5. WHT accrues in the encrypted escrow; the business partner decrypts its own invoice from the buyer's bills vault. The bill appears under the business partner's **Get paid** as soon as it is confirmed, with its status (awaiting payment / paid / cancelled).

### 4. Emergency stop
Each vault has owner-only `pause()` / `unpause()`: pausing blocks creating runs/bills and payouts, while cancelling and the budget-proof steps stay available.

### Privacy model

| Public on-chain | Encrypted (ciphertext handle only) |
|---|---|
| Business wallet, vault addresses, ERC-7984 token | — |
| Run: id, label, creator, timestamps, status, payslip count, employee wallets, tax rates | every gross, tax, net, total, budget cap, `withinBudget`, tax escrow |
| Bill: id, salted reference commitment, business partner wallet, WHT rate, timestamps, status | amount, WHT, net, tax escrow |
| The single 1-bit budget answer after request + KMS certificate | everything else about the run |
| Encrypted-transfer events | balances and transfer amounts |
| **Backend-visible:** names, usernames, emails, dates, invoice numbers, records, ciphertext handles, invoice-reference salt | **never** an amount in plaintext; audit metadata is sanitized to IDs/counts/status/tx hashes |

Handles are ACL-scoped with **staged recipient access**: at creation only the vault owner (and contract) can decrypt payslip/invoice amounts; the employee/business partner receives ACL only when the run executes / invoice is paid, so a cancelled or wrong-recipient draft never reveals the amount. Run totals and escrow remain owner-only. The only public decryption is the 1-bit budget result. Public view in the app hides amounts and server/directory metadata (employee/business-partner names, buyer business, invoice number, due date), showing only chain-public fields such as wallets, tax rates, status and timestamps.

**Metadata limits:** wallets, labels, tax/WHT rates, timestamps, status, headcount, and relationship timing are public or backend-visible and can support correlation even though amounts stay encrypted. Backend PII is minimized in audit logs/claim responses and redacted in server logs, but directory records still exist off-chain. Roadmap: scoped auditor/accountant decryption grants, field-level PII encryption, retention/deletion controls, and generic-label/anti-correlation options.

---

## Architecture

```
┌──────────────────────────────┐   HTTPS/JSON    ┌───────────────────────────────┐
│ @veyro/web                   │ ◄─────────────► │ @veyro/backend                │
│ React 19 · Vite · Tailwind   │                 │ Fastify 5 · TypeScript · Zod  │
│ wagmi · viem                 │                 │ SIWE + JWT · PostgreSQL       │
│ @zama-fhe/react-sdk          │                 │ chain verifier + event indexer│
│ Privy passkey wallet         │                 │                               │
│ Pimlico (sponsored fees)     │                 │                               │
└──────────────┬───────────────┘                 └───────────────┬───────────────┘
               │ encrypted inputs + signed txs                   │ receipts, logs (viem)
               │ (EIP-7702 user ops, gas paid by Pimlico)        │
               ▼                                                 ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ BNB Smart Chain Testnet (97) · Zama FHEVM host · cUSDCMock (ERC-7984)        │
│ VeyroVaults → per-business VeyroPayrollVault + VeyroInvoicePay (owner-only)  │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Sign-in and fees.** A passkey signs the person in through Privy and creates an embedded wallet (an EOA whose key is held by Privy). The wallet's writes go through Pimlico's bundler as EIP-7702 user operations on EntryPoint v0.8; Pimlico's paymaster sponsors them, so the wallet never holds tBNB. The EIP-7702 delegation keeps the same address, so SIWE, the vault owner checks, Zama decryption permits and FHE input proofs all see the same account as any other wallet. An existing browser wallet can also connect through Privy as a secondary path — it keeps its address/account and pays its own test BNB, and no embedded wallet is created for it. A build without `VITE_PRIVY_APP_ID` falls back to a directly connected browser wallet. Sponsorship requires `VITE_PIMLICO_SPONSORSHIP_POLICY_ID` as well as the API key: without a policy the app refuses to sponsor (no uncapped fees) and the wallet pays its own test BNB. If sponsorship is declined before a user operation is submitted and the wallet holds enough test BNB, the call falls back to paying directly; an ambiguous submission is never resent.

### Repository layout

```
veyro/
├─ packages/
│  ├─ contracts/        Foundry project (Solidity 0.8.27)
│  │  ├─ src/           VeyroVaults.sol · VeyroPayrollVault.sol · VeyroInvoicePay.sol
│  │  ├─ test/          60 Forge tests (factory, payroll, invoices, token fixture)
│  │  ├─ script/        DeployVeyro.s.sol
│  │  ├─ scripts/       deploy.mjs (viem fallback + manifest) · export-abis.mjs
│  │  ├─ deployments/   97.json (live manifest)
│  │  ├─ abis/          exported ABIs consumed by the web app
│  │  └─ SPEC.md        v2 contract spec, privacy model, ACL matrix, invariant register
│  ├─ backend/          Fastify API + Postgres (full reference: packages/backend/README.md)
│  └─ web/              React app (page map + notes: packages/web/README.md)
├─ package.json         workspaces + root scripts
├─ render.yaml          Render Blueprint: backend web service + env vars (DEPLOYMENT.md)
├─ netlify.toml         Netlify build, SPA redirect, cache headers
├─ DEPLOYMENT.md        Neon + Render + Netlify step-by-step guide
└─ README.md
```

### Tech stack

| Layer | Stack |
|---|---|
| **Contracts** | Solidity `^0.8.27`, `@fhevm/solidity 0.14.9`, `@openzeppelin/confidential-contracts 0.5.3` (ERC-7984), OpenZeppelin Contracts `^5.6.1`, `ZamaMultiChainConfig`, Foundry + `@fhevm/forge 0.14.2` |
| **Backend** | Node.js ≥ 22, TypeScript, Fastify 5, Zod 3, `pg` (raw SQL), `jose` (HS256 JWT), viem 2, PostgreSQL (Neon), Vitest 3, tsx |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind 4, wagmi 3, viem, TanStack Query (+ persisted cache), `@zama-fhe/react-sdk` + `@zama-fhe/sdk` 3.10, `@privy-io/react-auth` + `@privy-io/wagmi` (passkey sign-in, embedded wallet), `permissionless` + Pimlico (bundler/paymaster, EIP-7702) |
| **Network** | BNB Smart Chain Testnet — Chain ID **97**. `ZamaMultiChainConfig` also knows Chain ID 56, but Veyro is not mainnet-deployed or independently audited. |

### Caching (fast repeat visits, usable offline)

- **Query cache in `localStorage`** (`packages/web/src/lib/cache.ts`, `PersistQueryClientProvider` in `App.tsx`): plain contract reads only (`readContract`, `readContracts`, `balance`). Business profile, directory and record queries stay in memory because they contain names, emails and invoice metadata. Restored for up to 24 h; data counts as fresh for 30 s and refreshes in the background; sign-out and wallet change clear the persisted cache and saved activity scans.
- **Never written to disk:** decrypted amounts, company directory/record data, the Zama SDK's queries (`zama.decryption`, `zama.confidentialBalance`, permits), log-scan query results, catch-up posts, and the SIWE token (tab-only `sessionStorage`). The allow-list lives in `isPersistedQuery`.
- **Per-vault log scans** keep their own saved cursor (`veyro.activity.v1:…`) starting from the vault's creation block, so a reload reads only new blocks.
- **Last decrypted figures stay on screen while they update** (`packages/web/src/lib/decrypted.ts`): while the session is unlocked, amounts already decrypted are remembered **in memory only**, so leaving and returning to a page shows them at once, and when a deposit or payment gives a balance a new encrypted handle the previous figure stays until the new one is decrypted and then changes in place — no flash back to lock marks. When the session locks, the wallet changes or the tab closes, they are gone. A balance screen that is open and unlocked re-checks chain reads and deposits every 15 s in the background; decryption runs again only if a handle actually changed. The send form and the pay button always decide on the fresh value, never on the remembered one.
- **App shell service worker** (`packages/web/public/sw.js`, production only): hashed `/assets/*` cache-first; pages network-first with the cached page as offline fallback; other static files stale-while-revalidate. API and chain RPC calls are other origins and are never cached there.

---

## Quick start

Prerequisites: Node.js ≥ 22, PostgreSQL (Neon or local), [Foundry](https://getfoundry.sh/) for contracts, and a browser with passkey support (laptop PIN/biometrics or a phone) for sign-in. A browser wallet on BNB Smart Chain Testnet (e.g. MetaMask) is only needed for the no-Privy fallback build.

```bash
git clone https://github.com/mhizer-fatai/veyro.git
cd veyro
npm install
```

### 1. Backend
```bash
cd packages/backend
cp .env.example .env      # set DATABASE_URL and JWT_SECRET (32+ chars)
npm run migrate           # applies migrations 001 → 007
npm run dev               # http://localhost:4000 · Swagger at /docs
```
Secrets only: `DATABASE_URL` and `JWT_SECRET` (required) and `BSC_TESTNET_RPC_URL` (optional — fallback RPC such as Alchemy, tried when the public RPC fails). Everything about the deployment itself is written in [`packages/backend/src/config/deployment.ts`](packages/backend/src/config/deployment.ts): chain 97, VeyroVaults address + start block, token addresses, the website origin (CORS + SIWE), session lengths and indexer poll interval. The backend holds no gas key and never sends tBNB: network fees are handled in the web app (Privy + Pimlico, below).

### 2. Web app
```bash
cd packages/web
cp .env.example .env      # VITE_API_URL=http://localhost:4000, VITE_BSC_RPC_URL=<RPC with eth_getLogs>
npm run dev               # http://localhost:5173  (or: npm run web:dev from the repo root)
```
Open the app on chain 97, choose **Business** or **Employee**, and click **Continue with a passkey**: it creates a Privy embedded wallet whose network fees are sponsored by Pimlico (no browser extension and no test BNB needed). One free signature (SIWE) signs you in. Set `VITE_PRIVY_APP_ID`, `VITE_PIMLICO_API_KEY` and `VITE_PIMLICO_SPONSORSHIP_POLICY_ID` in `packages/web/.env` to turn on the passkey path with sponsored fees (the policy is required — a key alone never sponsors); without `VITE_PRIVY_APP_ID` the app falls back to connecting a browser wallet directly on BNB testnet. For phone testing on the same Wi-Fi: `vite --host 0.0.0.0` and set `VITE_API_URL` to the machine's LAN address.

### 3. Tests

```bash
npm run contracts:test                # Foundry: 66 tests
npm run backend:test                  # Vitest: 53 tests, 8 suites (PGlite in-memory)
npm --workspace @veyro/web run test   # Vitest: 120 tests
```

### Contracts

```bash
cd packages/contracts
forge build
forge test                # 60 tests
npm run export-abis       # writes abis/ (VeyroVaults, VeyroPayrollVault, VeyroInvoicePay, registry)
node scripts/deploy.mjs   # resolves cUSDCMock from Zama's registry, deploys VeyroVaults, writes deployments/97.json
```
Full behaviour specification and invariant register: [`packages/contracts/SPEC.md`](packages/contracts/SPEC.md).

### Deploying

The repo ships with the configuration for the free hosting setup: **Neon** (Postgres), **Render** (backend: [`render.yaml`](render.yaml) — build, migrations on start, health check, env vars) and **Netlify** (website: [`netlify.toml`](netlify.toml) — SPA routes, asset/worker cache headers). Step-by-step instructions, the values each host needs and a troubleshooting table are in [`DEPLOYMENT.md`](DEPLOYMENT.md).

---

## Backend in brief

Full API reference: [`packages/backend/README.md`](packages/backend/README.md).

- **Auth:** wallet-only SIWE → HS256 JWT. Org routes require the authenticated wallet to be the business owner (`organizations.created_by`).
- **Accounts:** `POST /api/v1/orgs {name, username}` creates a business and reserves its business `@username`; employees are added by `@username`; creation returns a private single-use invite token once (only its SHA-256 hash is stored), the owner can reissue it (`POST /orgs/:orgId/employees/:employeeId/claim-invite`, revoking earlier unused invites), and the employee claims with `{username, inviteToken}` (`POST /claims/employee`); business partners are other businesses looked up by business `@username`.
- **Verification (always on):** `execute` requires the business's vault to have emitted `RunExecuted` for that run — and the server takes the executed handles and time from that event, not from the client. The same applies to `RunCreated`, `BudgetCheckRequested`, `BudgetCertified` (the answer must match), `RunCancelled`, `InvoiceCreated`, `InvoicePaid` and `InvoiceCancelled`. A transaction that is missing, reverted, addressed elsewhere, or for a different id is a `400`.
- **Indexer (always on):** watches `VeyroVaults` for `BusinessVaultsCreated`, registers each business's two vaults in `vault_registry`, syncs the business record, then indexes each vault's own events (scoped to its owner business) with per-vault cursors. The registry is also the authority for which vault a business's transactions must touch.
- **Never stores amounts.** Handles only, plus metadata and directories. Audit log is metadata-only.
- **Network fees (Privy + Pimlico):** the web app signs in through Privy with a **passkey first**, or an existing external browser wallet as a secondary path (no email or socials). The passkey creates a Privy embedded wallet; its calls go out as EIP-7702 user operations whose fee Pimlico's paymaster sponsors on BNB testnet, so it never needs test BNB. The backend holds no gas key and sends no tBNB. (External wallets pay their own test BNB from the official BNB Chain faucet. A build without `VITE_PRIVY_APP_ID` falls back to the old direct browser-wallet connect.)

Key routes (all under `/api/v1`): `/auth/*`, `/orgs`, `/orgs/:orgId/employees`, `/orgs/:orgId/vendors`, `/orgs/:orgId/payroll-runs` (+ `confirm`, `budget-check`, `certify`, `execute`, `cancel`), `/orgs/:orgId/invoices`, `/public/vaults/:address/blocks` (unauthenticated: block numbers where the indexer saw events of a vault — hints the web app uses to read old logs that public RPCs have pruned), `/orgs/:orgId/invoices` (+ `confirm`, `pay`, `batch-pay`, `cancel`), `/orgs/:orgId/get-paid`, `/claims/employee`, `/me/payslips`, `/me/employee`, `/health`.

---

## Testing & verification status

| Suite | Result |
|---|---|
| Contracts (`forge test`) | **66 / 66** — VeyroVaults, payroll vault (incl. 256-run fuzz of tax maths, multi-run invariants, forged/over-budget proofs, remitTax, pause rules, solvency certificates), invoice vault (incl. solvency certificates), ERC-7984 fixture |
| Backend (`vitest run`) | **53 / 53** across 8 suites — incl. chain verification (8), indexer vault discovery/isolation/pruned-gap handling/event-block hints (8), origin-aware SIWE + CORS, invite-only employee claims and privacy checks |
| Web (`vitest run`) | **132 / 132** across 12 files — incl. sponsorship policy gating, wallet selection, legacy-vault detection and cache persistence rules (what is saved, what never is, `bigint`/`Map` round-trip), in-memory decrypted figures (last value kept, cleared on lock), usernames and invoice commitments |
| Live testnet E2E (showcase business `@acmelagos`) | Passed through the real UI on BSC Testnet 97: signup + vault creation → encrypted funding → encrypted budget cap → 2-person payroll through execution (tx `0xe369…b2d8`) → bill through payment (tx `0x2d37…d5d8`) → business partner Get paid decrypt → employee payslip unlock (net 465.00) |
| Passkey + gasless E2E (BNB testnet 97) | New passkey → Privy embedded wallet with **0 tBNB** → SIWE → **Create business** → EIP-7702 delegation to the Simple7702 account (`0xef0100…`) → Pimlico paymaster sponsors the user operation on EntryPoint v0.8 → payroll and bills vaults deployed → Zama decryption permit signed and unlocked by the same wallet |
| Live backend checks | Indexer registered `@acmelagos`'s vaults (block `151355006`) from `BusinessVaultsCreated` and projected all 8 vault events (6 payroll, 2 bills); verifier accepted the real execute tx `0xe369…b2d8` and rejected a fake hash and a wrong run id with 400 |

Not done yet: third-party security audit. (Optional later: BscScan source verification — steps are in `packages/contracts/VERIFY.md`.)

- **Live hosting check (31 Dec 2026):** Website on Netlify serves the latest bundle with `sw.js` active; sign-in (SIWE) through the Render API; 10 pages render with 0 errors; unlock + Zama decryption on the live site work; public event-block hint endpoint answers. Render free cold start ≈ 30–60 s after 15 min idle.

---

## Security model & limits

- **Owner-only vaults.** Every state-changing function on a payroll or bills vault is `onlyOwner`; the owner is the business wallet that created the vault pair. No operators, approvers, auditors, disclosures or admin keys exist.
- **On-chain solvency certificate.** ERC-7984 transfers an encrypted 0 when a vault is short instead of reverting, so execution/payment now requires a public 1-bit solvency certificate: the contract proves its encrypted balance covers the obligation's **gross** amount plus every active reservation and the tax escrow, and a passing certificate atomically reserves that gross amount (epoch-bound, so concurrent obligations cannot certify against the same balance; cancellation releases the reservation, execution consumes it, and a false certificate can be re-requested after funding). Amounts and balances stay encrypted; only the yes/no bit is public. Withheld tax remains an escrow **ledger** inside the same vault balance, not segregated custody, and is counted in every solvency check; `remitTax` reduces the ledger only by the actual transferred amount. Already-deployed vaults keep their old bytecode — solvency, staged ACL and `remitTax` exist live only in new vaults created from a redeployed factory. The web app probes each vault (`solvencyEpoch()`): legacy vaults still read and pay, but only after an explicit warning that they have no funds proof and a short vault can be marked paid while sending zero; creating new vaults is recommended.
- **Two-step budget proof.** `requestBudgetCheck` makes only the 1-bit `withinBudget` decryptable; `certifyBudget` verifies the KMS signature and is single-use per run.
- **Bounded batches.** Up to 12 payslips per run and up to 10 bills per batch payment (sized to FHEVM HCU/gas limits on testnet).
- **One pair per wallet.** `VeyroVaults` issues one payroll vault + one bills vault per business wallet; the app treats a wallet as owning one business.
- **No upgradeability.** Vaults are immutable contracts; a logic change means redeploying `VeyroVaults`.
- **Nothing decrypted touches disk.** Unlock keys live in tab memory for 15 minutes; decrypted values are held by the Zama SDK in memory only (`gcTime: 0`) plus a small in-memory "last figure" store (`lib/decrypted.ts`) that is cleared on lock or wallet change, and the persisted query cache is an allow-list of plain contract reads only (directory/record queries are memory-only and cleared on sign-out/wallet change) — verified by test and by browser checks after unlocking amounts (including a reload and a full lock/unlock cycle).
- **Known operational notes.** The indexer starts at the `VeyroVaults` deployment block, so it only sees vaults created through it; it indexes in 10,000-block chunks and skips blocks whose history a public RPC has pruned (`getLogsSplittingGaps`), so gaps neither stop it nor make it re-read. The web app starts each vault scan at the vault's creation block (from the backend registry), reads logs in batches of six with a small pause between log reads, waits out `429`/`5xx` answers and retries, and keeps each vault's scan in the browser so a reload only reads new blocks. Public testnet RPCs prune receipts/logs after roughly a day: a block whose logs are gone is read from its receipts on the official BNB Chain RPC (`eth_getBlockReceipts`) and decoded for the same events, so older runs, bills and deposits still appear. Very dense bursts from one IP can still get throttled by free public RPCs: the backend then falls back to `BSC_TESTNET_RPC_URL` (e.g. Alchemy), and the browser prefers `VITE_ALCHEMY_RPC_URL` when it is set (falling back to the public RPC), which also keeps log scans and decryption permits off the public RPC; otherwise only the public RPC is used.

---

## Roadmap

- [x] Zama FHEVM v0.14 contracts with ERC-7984 token, per-business vaults, pause, invariant tests
- [x] Two-account backend (Business + Employee), usernames & invites, business partners by business username, Get paid
- [x] Web app with in-browser Zama encryption/decryption, per-business vaults and live testnet E2E
- [x] Passkey sign-in with a Privy embedded wallet and Pimlico-sponsored EIP-7702 network fees (no test BNB needed)
- [x] Backend on-chain verification of submitted transactions + indexer for `VeyroVaults` and every business vault
- [x] Deploy on Render + Netlify + Neon — live at [veyro-payroll.netlify.app](https://veyro-payroll.netlify.app) / [veyro-0o0p.onrender.com](https://veyro-0o0p.onrender.com)
- [ ] BscScan source verification (optional; steps in `packages/contracts/VERIFY.md`)
- [ ] Future: PDF/accountant export, multi-business per wallet, mainnet (BSC 56) deployment with official cUSDC/cUSDT from Zama's registry

---

*Veyro — confidential payroll and B2B payments on BNB Chain. Amounts stay encrypted; everything else stays verifiable.*
