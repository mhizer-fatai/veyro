# Veyro Contracts (`@veyro/contracts`)

Solidity contracts powering **Veyro — Confidential B2B Payments, Accounts Payable & Compliant Payroll** on BNB Smart Chain (Zama FHEVM v0.14 + ERC-7984).

## Official tokens — no mocks in production

Veyro does **not** deploy its own stablecoin or wrapper. Every vault points at the **official Zama-verified confidential token** resolved on-chain from Zama's **Confidential Token Wrappers Registry** (the registry is the source of truth, not a token list).

| Chain | Zama Wrappers Registry | Underlying (ERC-20) | Verified confidential token (ERC-7984) |
|---|---|---|---|
| **BNB Smart Chain Testnet (97)** | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` | `USD Coin (Mock)` — `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | **`cUSDCMock`** — `0xbD875FBC6048461f703691793049Da082CeF9e78` |
| BNB Smart Chain Mainnet (56) — Q1 2027 | configured via env at deploy | official USDC / USDT | resolved from registry (`getConfidentialTokenAddress`) |
| Ethereum Sepolia (11155111) — optional | `0x2f0750Bbb0A246059d80e94c454586a7F27a128e` | `Tether USD (Mock)` — `0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0` | **`cUSDTMock`** — `0x4E7B06D78965594eB5EF5414c357ca21E1554491` |

**Verified on-chain (BSC Testnet, block 150,202,195):**
`registry.getConfidentialTokenAddress(0xF468…24DC)` → `(true, 0xbD875FBC6048461f703691793049Da082CeF9e78)`.

Token facts worth knowing (as of Dec 2026):
- **Testnets do not carry real Circle USDC / Tether USDT.** Testnet "USDC"/"USDT" are faucet/mock ERC-20s; the "official" part is that Zama's registry maps them to a **verified ConfidentialWrapper**.
- **On BSC Testnet today, Zama lists only one confidential wrapper: `cUSDCMock`.** There is no confidential USDT wrapper on BSC Testnet yet.
- **USDT (Zama-verified `cUSDTMock`) is live on Ethereum Sepolia** — Veyro contracts are chain-agnostic (`ZamaMultiChainConfig` + constructor-injected `IERC7984 paymentToken`), so a Sepolia deployment simply resolves that token from Sepolia's registry.
- **BSC Mainnet (Q1 2027):** official USDC/USDT confidential wrappers will be resolved from Zama's registry at deploy time with zero contract changes.

## Architecture (`src/`)

| Contract | Role |
|---|---|
| `VeyroComplianceACL.sol` | Shared auditor ("Observer") registry per entity contract. Only the entity itself can mutate its auditor list. |
| `VeyroPayrollVault.sol` | Per-org confidential payroll vault. Constructor takes `IERC7984 paymentToken_` (the Zama-verified wrapper). Encrypted gross inputs (`externalEuint64`), homomorphic PAYE (`tax = gross * bps / 10000`), encrypted budget cap + 1-bit KMS-certified `withinBudget` proof, confidential batch payouts, encrypted statutory tax escrow, auditor ACL grants, time-boxed employee selective disclosure. |
| `VeyroInvoicePay.sol` | Per-org confidential B2B invoice-to-pay vault. Encrypted vendor invoices, homomorphic WHT split, single & atomic batch settlement, encrypted WHT escrow, auditor access, vendor selective disclosure. |
| `interfaces/IConfidentialTokenWrappersRegistry.sol` | Minimal interface to Zama's Wrappers Registry used by the deploy script (and available to any on-chain validator). |

`test/mocks/MockUSDC.sol` and `test/mocks/MockConfidentialWrapper.sol` are **test-only fixtures** for local in-memory Foundry tests (no RPC fork required). They are never deployed to any network.

## Key flows

### Payroll run
1. Employer shields USDC → cUSDCMock using Zama's official wrapper: `underlying.transferAndCall(cUSDCMock, amount, abi.encodePacked(to))` (ERC-1363 single tx) or `approve` + `wrap(to, amount)`.
2. Employer funds the vault: `cUSDCMock.confidentialTransferAndCall(vault, encryptedAmount, inputProof, "")` — or wraps directly to the vault address.
3. Employer sets encrypted budget cap: `Vault.setBudgetCap(externalEuint64 cap, proof)`.
4. HR/AP operator drafts run: `Vault.createPayrollRun(runId, label, employees[], externalEuint64 gross[], uint16 bps[], inputProof)` — one ZK proof covers every encrypted input in the batch (max 12 per batch).
5. CFO requests public decryption of the 1-bit `withinBudget` result: `Vault.requestBudgetCheck(runId)`.
6. Off-chain: Zama SDK public decryption → `(passed, decryptionProof)`.
7. CFO certifies: `Vault.certifyBudget(runId, passed, proof)` — `FHE.checkSignatures` verifies KMS signatures.
8. CFO executes: `Vault.executePayrollRun(runId)` → confidential net transfers to employees via `paymentToken.confidentialTransfer`, withheld tax added to encrypted tax escrow.

### Auditor ("Observer") access
- Owner: `Vault.setAuditor(auditor, true)` → `Vault.grantAuditorAccess(runId, auditor)`.
- Auditor wallet decrypts run totals, every payslip (gross/tax/net) and the tax escrow handle via authorized user-decryption (EIP-712).
- On every execution the rotated tax-escrow handle is re-allowed to all approved auditors automatically.

### Employee selective disclosure (proof of income)
- Employee: `Vault.grantPayslipDisclosure(runId, payslipIndex, viewer, expiresAt)` → emits `grantId`.
- Validity: `Vault.isDisclosureValid(grantId)` (unrevoked & `block.timestamp <= expiresAt`).
- Revoke: `Vault.revokeDisclosure(grantId)`.

> **Revocation semantics:** Zama's FHEVM ACL `allow` is append-only (no on-chain un-allow). `isDisclosureValid` + grant registry + backend/API enforcement govern the validity window; production can rotate handles per period for hard cryptographic expiry.

### B2B invoice-to-pay
- Draft: `InvoicePay.createInvoice(invoiceId, referenceHash, vendor, whtBps, externalEuint64 amount, inputProof)`.
- Settle: `InvoicePay.payInvoice(invoiceId)` or `InvoicePay.payInvoiceBatch(invoiceIds[])`.
- Audit: `InvoicePay.setAuditor(...)` + `InvoicePay.grantAuditorAccess(invoiceId, auditor)`.
- Vendor disclosure: `InvoicePay.grantInvoiceDisclosure(invoiceId, viewer, expiresAt)` (only after `PAID`).

## Local development

```bash
cd packages/contracts
forge build
forge test -vv          # 33 tests, ~0.5s runtime
forge test --gas-report
npm run export-abis      # writes abis/*.json (3 production contracts + registry interface)
```

Tests use `@fhevm/forge`'s `TestFhevm` (in-memory cleartext FHEVM host) with real encrypted inputs, KMS public-decryption proofs, and ACL permission checks.

## Deploy to BNB Smart Chain Testnet (Chain ID 97)

```bash
export BSC_TESTNET_RPC_URL=https://data-seed-prebsc-1-s1.bnbchain.org:8545
export DEPLOYER_PRIVATE_KEY=0x...
# optional: export VEYRO_OWNER=0x...
# optional: export WRAPPER_REGISTRY=0x...  UNDERLYING_TOKEN_ADDRESS=0x...
forge script script/DeployVeyro.s.sol:DeployVeyro --rpc-url $BSC_TESTNET_RPC_URL --private-key $DEPLOYER_PRIVATE_KEY --broadcast
```

The script resolves the official wrapper from the registry, reverts if the pair is missing/revoked, then deploys `VeyroComplianceACL`, `VeyroPayrollVault`, `VeyroInvoicePay` and writes `deployments/97.json` (`wrapperRegistry`, `underlyingToken`, `confidentialToken`, `complianceACL`, `payrollVault`, `invoicePay`).

## Contract addresses (Zama host, resolved automatically)

`ZamaMultiChainConfig` resolves via `block.chainid` (`@fhevm/solidity/config/ZamaConfig.sol`):
- BNB Smart Chain Testnet (97): `ACL 0x9Adac…ac36`, `FHEVMExecutor 0x24f6…ce08`, `KMSVerifier 0x1F7C…cdcB`
- BNB Smart Chain Mainnet (56): `ACL 0xf54F…5bc9`, `FHEVMExecutor 0x2bD8…db25`, `KMSVerifier 0x3895…a06F`
