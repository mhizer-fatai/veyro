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
- [x] **Deployed to BNB Smart Chain Testnet (97)** → [`deployments/97.json`](packages/contracts/deployments/97.json)
  - `VeyroComplianceACL` `0xe3a1fE69190D98E407180375305F69F0A4ead964`
  - `VeyroPayrollVault` `0xCb20C1bb396Fb79577442E2F2E531359C2c20BE0`
  - `VeyroInvoicePay` `0x4F94aB1Dc538bAF566F360e4f2Bdcce9189C7ef3`
  - token: official Zama `cUSDCMock` `0xbD875FBC6048461f703691793049Da082CeF9e78`
  - verified on-chain: `owner()` = deployer, `paymentToken()` = cUSDCMock, `compliance()` = ACL, tax escrow handle initialized
- [x] Neon PostgreSQL provisioned → migrations `001_init`, `002_relayer`, `003_smart_accounts` applied; addresses injected in `packages/backend/.env`
- [ ] `@veyro/backend` (Phase 2) — **in progress**
  - [x] Package scaffold: Fastify 5 + Zod env validation + OpenAPI Swagger UI (`/docs`) + vitest
  - [x] PostgreSQL connection pool + SQL migration runner (`npm run migrate`)
  - [x] Zero-plaintext schema `migrations/001_init.sql` (organizations, users, org_members RBAC, auth_nonces, employees, vendors, payroll_runs, payslips, invoices, approvals, compliance_auditors, disclosure_grants, indexed_events, indexer_cursor, audit_log — monetary values are `CHAR(66)` ciphertext handles only)
  - [x] Auth (hackathon): **Connect wallet** — SIWE (EIP-4361): `GET /api/v1/auth/nonce`, `POST /api/v1/auth/verify` → HS256 JWT, `GET /api/v1/auth/me` (`requireAuth` preHandler) + tests
  - [ ] 6-role RBAC guards (`requireOrgRole`) + organizations / members endpoints
  - [ ] **Gas Station relayer (hackathon)**: automatic tBNB drip after wallet connect (`POST /api/v1/relayer/gas`, SIWE-gated, rate-limited, `migrations/002_relayer.sql`) → testers never visit a faucet
  - [ ] *(stretch)* **ERC-2771 meta-tx relayer**: zero-popup, gasless CFO approvals (`requestBudgetCheck`, `certifyBudget`, `executePayrollRun`, `payInvoice`) — encrypted-input calls stay direct
  - [ ] Organization & directory CRUD endpoints
  - [ ] Maker-Checker payroll run & invoice workflow endpoints
  - [ ] BSC Testnet event indexer (viem)
- [ ] `@veyro/sdk` (Phase 3)

### Hackathon UX flow (connect wallet, gas on us)

> **Connect wallet** → SIWE login → backend automatically tops up 0.02 tBNB if low (Gas Station) →
> employer adds staff → enters salaries (encrypted in-browser) → **click "Run payroll"** →
> budget proof → **"Approve & Execute"** → done. Testers never visit a faucet and never think about gas.
> Employee logs in with their wallet → payslip & balance appear decrypted.

### Post-hackathon roadmap — full Web2-like login (not built for the hackathon)

> **Continue with Google** → embedded signer (Privy/Dynamic) → **ERC-4337 smart account** (the on-chain `msg.sender`) →
> **paymaster** sponsors gas → passkey/Face ID confirmations. No seed phrase, no extension, no gas token.
> Zama supports this out of the box: encrypted inputs bind to the smart account address as `msg.sender`,
> and user-decryption permits verify ERC-1271 smart-account signatures.
> Tables are already reserved in `migrations/003_smart_accounts.sql`.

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
