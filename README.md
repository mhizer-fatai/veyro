# Veyro

**Confidential B2B Payments, Accounts Payable & Compliant Payroll for African Enterprises.**

Built for the **BNB Chain Privacy Hackathon** — **Zama Track ($10,000)**.

> Counterparty addresses, timestamps, and settlement events are public on BNB Smart Chain.
> Salaries, vendor invoice amounts, treasury balances, and statutory withholdings stay encrypted
> via Zama FHEVM (ERC-7984) — with scoped decryption for auditors and selective disclosure for employees.

## Monorepo layout

```
veyro/
├─ packages/
│  ├─ contracts/   # Solidity + Foundry (Zama FHEVM v0.14, ERC-7984, @fhevm/forge tests)
│  ├─ backend/     # Node.js + PostgreSQL (Neon) zero-plaintext API + BSC event indexer   [Phase 2]
│  └─ sdk/         # Headless TypeScript SDK + hooks for the React UI                   [Phase 3]
├─ package.json    # npm workspaces
└─ tsconfig.base.json
```

## Status

- [x] PRD (`Veyro-PRD.pdf`)
- [x] Monorepo + `@veyro/contracts` scaffolding
- [x] Production contracts: `VeyroComplianceACL`, `VeyroPayrollVault`, `VeyroInvoicePay` (+ registry interface)
- [x] **Official Zama-verified tokens only** — no mock tokens deployed. BSC Testnet resolves `cUSDCMock` (`0xbD875…9e78`) wrapping `USD Coin (Mock)` (`0xF468…24DC`) from Zama's Wrappers Registry (`0x84c5…Db43`). See [`packages/contracts/README.md`](packages/contracts/README.md#official-tokens--no-mocks-in-production).
- [x] Deployment script `script/DeployVeyro.s.sol` (registry lookup + validity checks) + ABI export script
- [x] Contract test suite passing — **33/33 tests** (`forge test`) + ABIs exported to `packages/contracts/abis/`
- [ ] Deploy to BNB Smart Chain Testnet (97) → `deployments/97.json` *(needs funded deployer key)*
- [ ] `@veyro/backend` (Phase 2) — **in progress**
  - [x] Package scaffold: Fastify 5 + Zod env validation + OpenAPI Swagger UI (`/docs`) + vitest
  - [x] PostgreSQL connection pool + SQL migration runner (`npm run migrate`)
  - [x] Zero-plaintext schema `migrations/001_init.sql` (organizations, users, org_members RBAC, auth_nonces, employees, vendors, payroll_runs, payslips, invoices, approvals, compliance_auditors, disclosure_grants, indexed_events, indexer_cursor, audit_log — monetary values are `CHAR(66)` ciphertext handles only)
  - [ ] Auth: **Web2-like login** — Google OAuth via embedded signer → ERC-4337 smart account (`smart_accounts`, `migrations/003_smart_accounts.sql`); JWT sessions + 6-role RBAC guards; ERC-1271 / Privy token verification on the backend
  - [ ] **Gasless UX**: ERC-4337 smart account + paymaster sponsorship (Privy / Pimlico / ZeroDev — provider decided by a spike on BSC Testnet 97). Fallback: tBNB Gas Station `POST /api/v1/relayer/gas` (`migrations/002_relayer.sql`)
  - [ ] Organization & directory CRUD endpoints
  - [ ] Maker-Checker payroll run & invoice workflow endpoints
  - [ ] BSC Testnet event indexer (viem)
  - [ ] *(optional)* ERC-2771 meta-tx relayer for zero-popup CFO approvals (`certifyBudget`, `executePayrollRun`, `payInvoice`)

### Target Web2-like UX flow (no crypto jargon)

> **Continue with Google** → smart account silently created → employer adds staff by email/wallet →
> enters salaries (encrypted in-browser, invisible to user) → **click "Run payroll"** → **passkey/Face ID** confirmation →
> done. No seed phrase, no gas token, no "approve", no "wrap", no addresses on screen.
> Employee gets an email → logs in with Google → sees their payslip & balance decrypted (ERC-1271).
>
> Smart account = on-chain `msg.sender`, so Zama encrypted inputs and ERC-1271 decryption work without contract changes.
- [ ] `@veyro/sdk` (Phase 3)

### Test coverage summary

| Suite | Tests | Covers |
|---|---|---|
| `ConfidentialTokenTest` *(test mocks)* | 8 | Faucet + cooldown, wrap → encrypted balance, ERC-1363 single-tx wrap, encrypted transfers, insufficient-balance → 0 (no revert leak), public-decrypt `unwrap` + `finalizeUnwrap`, balance ACL isolation |
| `VeyroPayrollVaultTest` | 14 | Encrypted gross import, homomorphic PAYE (`7%`), totals, per-employee ACL isolation, `withinBudget` public-decrypt + `certifyBudget` KMS verification, forged-proof rejection, confidential batch payout, tax escrow, auditor approval/grant + escrow rotation propagation, time-boxed selective disclosure + revoke, Maker-Checker split, ERC-7984 `confidentialTransferAndCall` deposit |
| `VeyroInvoicePayTest` | 11 | Encrypted invoice creation, homomorphic WHT (`5%` / `10%`), vendor ACL isolation, confidential settlement, double-pay guard, atomic batch settlement, cancel, auditor access + escrow propagation, vendor disclosure after `PAID` + revoke, Maker-Checker split |

## Quickstart — Contracts

```bash
cd packages/contracts
forge build
forge test -vv
npm run export-abis
```

See [`packages/contracts/README.md`](packages/contracts/README.md) for architecture, flows, deployment instructions, and security notes.

## Security invariants

1. **No plaintext monetary values on-chain** — every salary, tax, net pay, and vendor amount is an `euint64` ciphertext handle.
2. **Zero-plaintext backend** — PostgreSQL stores workflow metadata, RBAC, directories, and ciphertext handles (`bytes32`), never cleartext amounts.
3. **1-bit public budget proof** — a payroll run reveals only `withinBudget: bool` (KMS-signed via `FHE.checkSignatures`), never any salary.
4. **ACL isolation** — every payslip / invoice / escrow handle is explicitly allowed only to the relevant parties.
5. **Maker-Checker** — HR/AP operators can draft; only the owner/CFO can certify budget proofs and execute settlement.
