# Veyro Contracts (`@veyro/contracts`)

Solidity contracts powering **Veyro — Confidential B2B Payments, Accounts Payable & Compliant Payroll** on BNB Smart Chain (Zama FHEVM v0.14 + ERC-7984).

## Architecture

| Contract | Role |
|---|---|
| `MockUSDT.sol` | Testnet 6-decimal BEP-20 tUSDT with faucet and ERC-1363 `transferAndCall` (single-tx shielding). |
| `VeyroUSD.sol` | **cUSDT** — ERC-7984 confidential stablecoin (`ERC7984ERC20Wrapper` + `ZamaMultiChainConfig`). Wraps tUSDT into encrypted balances and transfers. |
| `VeyroComplianceACL.sol` | Shared auditor ("Observer") registry per entity contract. Only the entity itself can mutate its auditor list. |
| `VeyroPayrollVault.sol` | Per-org confidential payroll vault: encrypted gross inputs (`externalEuint64`), homomorphic PAYE (`tax = gross * bps / 10000`), encrypted budget cap + 1-bit KMS-certified `withinBudget` proof, confidential batch payouts, encrypted statutory tax escrow, auditor ACL grants, time-boxed employee selective disclosure. |
| `VeyroInvoicePay.sol` | Per-org confidential B2B invoice-to-pay vault: encrypted vendor invoices, homomorphic WHT split, single & atomic batch settlement, encrypted WHT escrow, auditor access, vendor selective disclosure. |

## Key flows

### Fixed-rate / encrypted payroll run
1. Employer funds vault: `MockUSDT.approve(wrapper)` → `VeyroUSD.wrap(vault, amount)` (or ERC-7984 `confidentialTransferAndCall` for already-shielded cUSDT).
2. Employer sets encrypted budget cap: `Vault.setBudgetCap(externalEuint64 cap, proof)`.
3. HR/AP operator drafts run: `Vault.createPayrollRun(runId, label, employees[], externalEuint64 gross[], uint16 bps[], inputProof)` — one ZK proof covers every encrypted input in the batch.
4. CFO requests public decryption of the 1-bit `withinBudget` result: `Vault.requestBudgetCheck(runId)`.
5. Off-chain: Zama SDK public decryption → `(passed, decryptionProof)`.
6. CFO certifies: `Vault.certifyBudget(runId, passed, proof)` — `FHE.checkSignatures` verifies KMS signatures.
7. CFO executes: `Vault.executePayrollRun(runId)` → confidential net transfers to employees, withheld tax added to encrypted tax escrow.

### Auditor ("Observer") access
- Owner: `Vault.setAuditor(auditor, true)` → `Vault.grantAuditorAccess(runId, auditor)`.
- Auditor wallet decrypts run totals, every payslip (gross/tax/net) and the tax escrow handle via authorized user-decryption (EIP-712).

### Employee selective disclosure (proof of income)
- Employee: `Vault.grantPayslipDisclosure(runId, payslipIndex, viewer, expiresAt)` → emits `grantId`.
- Validity: `Vault.isDisclosureValid(grantId)` (unrevoked & `block.timestamp <= expiresAt`).
- Revoke: `Vault.revokeDisclosure(grantId)`.

> **Note on revocation semantics:** Zama's FHEVM ACL `allow` is append-only (there is no on-chain un-allow). `isDisclosureValid` + the grant registry + backend/API enforcement govern the validity window; production deployments can rotate handles per period for hard cryptographic expiry.

### B2B invoice-to-pay
- Draft: `InvoicePay.createInvoice(invoiceId, referenceHash, vendor, whtBps, externalEuint64 amount, inputProof)`.
- Settle: `InvoicePay.payInvoice(invoiceId)` or `InvoicePay.payInvoiceBatch(invoiceIds[])`.
- Audit: `InvoicePay.setAuditor(...)` + `InvoicePay.grantAuditorAccess(invoiceId, auditor)`.
- Vendor disclosure: `InvoicePay.grantInvoiceDisclosure(invoiceId, viewer, expiresAt)` (only after `PAID`).

## Local development

```bash
cd packages/contracts
forge build
forge test -vv
forge test --gas-report
npm run export-abis
```

Tests use `@fhevm/forge`'s `TestFhevm` (in-memory cleartext FHEVM host) with real encrypted inputs, KMS public-decryption proofs, and ACL permission checks.

## Deploy to BNB Smart Chain Testnet (Chain ID 97)

```bash
export BSC_TESTNET_RPC_URL=https://data-seed-prebsc-1-s1.bnbchain.org:8545
export DEPLOYER_PRIVATE_KEY=0x...
# optional: export USDT_ADDRESS=0x...   export VEYRO_OWNER=0x...
forge script script/DeployVeyro.s.sol:DeployVeyro --rpc-url $BSC_TESTNET_RPC_URL --private-key $DEPLOYER_PRIVATE_KEY --broadcast
```

Writes `deployments/97.json` with all deployed addresses. Both `VeyroUSD` and entity contracts inherit `ZamaMultiChainConfig`, so the same bytecode targets BSC Testnet (97) now and BSC Mainnet (56) at Q1 2027 launch with zero code changes.

## Contract addresses (Zama host, resolved automatically)

`ZamaMultiChainConfig` resolves via `block.chainid` (`@fhevm/solidity/config/ZamaConfig.sol`):
- BNB Smart Chain Testnet (97): `ACL 0x9Adac…ac36`, `FHEVMExecutor 0x24f6…ce08`, `KMSVerifier 0x1F7C…cdcB`
- BNB Smart Chain Mainnet (56): `ACL 0xf54F…5bc9`, `FHEVMExecutor 0x2bD8…db25`, `KMSVerifier 0x3895…a06F`
