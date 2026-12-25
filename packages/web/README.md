# @veyro/web

Interim Veyro web app — **confidential payroll, accounts payable and vendor payments for African businesses** on BNB Smart Chain Testnet (97), built on the live `@veyro/backend` API.

This is the testable baseline UI wired end-to-end to the real backend. The final UI design is teammate-owned; the in-browser Zama FHE SDK encrypted-draft builder and wallet decryption land on top of this app.

## Stack

- **React 19 + TypeScript 5.7 + Vite 7 + viem 2** — no UI framework, no component library
- **Veyro Ledger design system** (`src/styles.css`) — warm ivory `#F6F3EC`, ink navy `#0E1B2A`, emerald `#0B6B53`, soft mint `#DCEFE7`, amber `#C98A2B`, brick `#B4463A`; Sora headings, Manrope body, JetBrains Mono for handles/addresses; 10–18px radii
- Reference designs were produced in Stitch: project `17004816404835263046` (*Veyro — Confidential Payroll & B2B Payments*), design system `assets/16074654504007833482` (*Veyro Ledger*)
- Hash-based routing (no router dependency), dependency-free data fetching hooks, accessible dialog/toast primitives

## Quick start

From the repo root:

```bash
npm install
npm run web:dev          # http://localhost:5173
```

Requires the backend on `http://127.0.0.1:4000` (`npm run backend:dev` from the repo root). Vite proxies `/api` to the backend so the browser stays same-origin at `http://localhost:5173`, which matches the backend's default `SIWE_DOMAIN=localhost:5173` and `SIWE_URI=http://localhost:5173`.

Scripts:

| Command | What it does |
|---|---|
| `npm run web:dev` | Vite dev server on `:5173` with `/api` proxy |
| `npm run web:typecheck` | `tsc --noEmit` |
| `npm run web:build` | `tsc --noEmit && vite build` → `dist/` |
| `npm run web:preview` | Preview the production build on `:5173` with the same proxy |

These are also available inside `packages/web` directly (`npm run dev`, `npm run build`, `npm run typecheck`, `npm run preview`).

## Wallet sign-in (SIWE only)

- **Browser wallet** — discovered via EIP-6963, falling back to `window.ethereum`. Switches to / adds BNB Smart Chain Testnet (chain 97), then signs the backend's EIP-4361 message (`personal_sign`). No wagmi, no passkeys, no smart-account/paymaster flow.
- **Local test wallet** — a browser-generated EOA stored in `localStorage` (`veyro.localWallet.v1`). It signs a real EIP-191/SIWE message, so the backend issues a real JWT — nothing is faked. Use it for demos when no extension is installed, or to play multiple roles in separate browser profiles. *Advanced → generate new test wallet* creates a fresh identity in this browser.
- Sessions are stored in `localStorage` (`veyro.session.v1`) and validated with `GET /auth/me` on load. A global 401 handler signs the user out with a notice.

## Routes & roles

| Role | Home | Routes |
|---|---|---|
| `OWNER`, `APPROVER`, `OPS_ADMIN` | `#/dashboard` | `/payroll`, `/payroll/:runId`, `/invoices`, `/invoices/:invoiceId`, `/employees`, `/vendors`, `/approvals`, `/team`, `/compliance`, `/audit`, `/gas`, `/settings` |
| `WORKER` | `#/me` | `/me` (payslips), `/me/disclosures` |
| `VENDOR` | `#/my-invoices` | `/my-invoices`, `/me/disclosures` |
| `AUDITOR` | `#/auditor` | `/auditor` (read-only console) |
| signed in, no org | `#/onboarding` | Onboarding: create workspace → add team → attach contracts + gas |

Deep links that a role cannot access redirect to that role's home. The sidebar, topbar and workspace switcher always reflect the caller's actual role on the current organization. Orgs are switched with the sidebar workspace switcher.

## What is wired (real API calls)

- **Onboarding** — create organization (`POST /orgs`), add approver / ops admin (`POST /members`), employee (`POST /employees`), vendor (`POST /vendors`), auditor (`POST /auditors`), attach shared contracts (`PATCH /orgs/:id`), request testnet gas (`POST /relayer/gas`), refresh workspaces (`GET /orgs`).
- **Command Center** — real payroll/invoice/employee/vendor/auditor/pending counts, active-run stepper, launch checklist derived from live data, pending approvals, approved auditors.
- **Payroll runs** — list with status tabs; detail with encrypted totals, payslips, on-chain trail, auditor access grants and disclosures. Actions: submit for approval, cancel, record budget-check request, record the 1-bit certification (pass/fail), record execution, grant an approved auditor access to the run, share one executed payslip (employee wallet only), revoke a disclosure (grantor only).
- **Invoices** — list with status tabs, vendor filter and batch-pay selection; detail with encrypted amounts, WHT, attachment metadata (ciphertext size + SHA-256, never contents), auditor grants and disclosures. Actions: submit, cancel, record payment, batch pay approved invoices, grant auditor access, share a paid invoice (vendor wallet), revoke a disclosure.
- **Directories** — employees (tax template + rate, status) and vendors (WHT, terms, status), create/edit with validation.
- **Approvals** — pending/approved/rejected/all inbox, approve or reject with a note; own requests have no decision buttons (maker-checker); gentle 15s auto-refresh while visible.
- **Team & roles** — admin seats with role change, revoke and reactivate; automatic portal memberships (WORKER/VENDOR) are summarized with links to the directories; role guide for all six roles.
- **Compliance & access** — approve/revoke auditors, record-level grant registry, all selective disclosures with grantor-only revoke.
- **Audit log** — searchable/expandable metadata-only feed (no amount fields).
- **Gas Station** — relayer status, balance, drip amount, cooldown, daily budget, last drip, request drip; handles `relayer_underfunded` and rate limits with clear guidance.
- **Settings** — organization profile (owner-only edits), contract addresses (with "Use shared testnet deployment"), verified token/registry addresses, wallet session details.
- **Portals** — worker payslips + disclosures; vendor invoices + disclosures; auditor granted runs/invoices + shared disclosures.

## Deliberately deferred

- **Encrypted draft creation.** Creating a `DRAFT` payroll run or invoice requires encrypting amounts with the Zama FHE SDK in the browser before calling the contracts. In this interim build the **New payroll run** / **New invoice** CTAs open an explainer modal instead; the final UI adds the draft builder. Lifecycle actions that record a contract transaction accept the transaction hash and optional handles exactly as the backend API expects.
- **Local decryption.** Amounts are shown only as encrypted-handle lock pills. Decrypting handles with the user's wallet (FHE SDK + EIP-712) arrives with the final UI; the app never requests or displays plaintext amounts.

## Environment variables

Copy `.env.example` to `.env` only if you need to override defaults:

| Variable | Default | Notes |
|---|---|---|
| `VITE_API_BASE_URL` | `/api/v1` | Proxied by Vite to `http://127.0.0.1:4000`; set an absolute URL when hosting separately (backend `CORS_ORIGIN` must allow it) |
| `VITE_CHAIN_ID` | `97` | BNB Smart Chain Testnet |
| `VITE_BSC_RPC_URL` | official testnet RPC | Used when adding/switching the chain in a wallet |
| `VITE_EXPLORER_URL` | `https://testnet.bscscan.com` | Tx and address links |
| `VITE_PAYROLL_VAULT_ADDRESS` | shared deployment | Prefills "Use shared testnet deployment" |
| `VITE_INVOICE_PAY_ADDRESS` | shared deployment | Same |
| `VITE_COMPLIANCE_ACL_ADDRESS` | shared deployment | Shown/connected to the shared deployment |

All Vite env values are public (no secrets).

## Source map

```
packages/web/
├─ index.html
├─ vite.config.ts          :5173 dev/preview + /api proxy
├─ src/
│  ├─ main.tsx             entry
│  ├─ App.tsx              session gate, hash routes, role guards, error boundary
│  ├─ styles.css           "Veyro Ledger" tokens + all component & responsive styles
│  ├─ lib/
│  │  ├─ api.ts            typed fetch client for every used endpoint + error envelope
│  │  ├─ types.ts          API record types
│  │  ├─ config.ts         chain/contract/token constants, countries, tax templates
│  │  ├─ wallet.ts         injected (EIP-6963/EIP-1193) + local test wallet, SIWE
│  │  ├─ hooks.ts          hash router, useLoad, document title helpers
│  │  └─ format.ts         address/handle/date/tax/wei + disclosure-state formatting
│  ├─ state/SessionContext.tsx   token, user, orgs, current org, sign-in/out
│  ├─ components/          Icon, ui primitives, Modal/Toast, WalletModal, AppShell,
│  │                       dialogs (lifecycle, auditor grant, disclosure, draft explainer),
│  │                       MyDisclosures
│  └─ pages/               Landing, Onboarding, Dashboard, PayrollList, PayrollDetail,
│                          InvoicesList, InvoiceDetail, Employees, Vendors, Approvals,
│                          Team, Compliance, AuditLog, GasStation, Settings,
│                          WorkerPortal, VendorPortal, AuditorConsole
```

## Verification performed

- `npm run web:typecheck` and `npm run web:build` pass.
- Headless Microsoft Edge (Playwright) end-to-end run against the live backend and Neon DB: **64/64 checks** across 7 personas (owner, approver, ops admin, employee, vendor, auditor, stranger) covering onboarding, directories, contract attach, gas request, payroll lifecycle (submit → approve → budget check → certify → execute), invoice lifecycle (submit → approve → pay → batch pay), auditor grants, selective disclosures, revocations, role route guards, maker-checker blocks, audit-log coverage, and zero amount fields in audit metadata — no uncaught page errors. The only console entry was the expected `503 relayer_underfunded` once demo drips drained the relayer; the UI surfaces it inline with faucet guidance.
- Desktop (1440px) and mobile (390px) layouts checked; no horizontal overflow on landing or onboarding.
