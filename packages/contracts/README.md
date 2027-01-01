# Veyro Contracts (`@veyro/contracts`)

Solidity contracts powering **Veyro** — confidential payroll and B2B payments for African businesses on **BNB Smart Chain** (Zama FHEVM v0.14 + ERC-7984).

- **Model in one line:** one `VeyroVaults` contract; each business wallet issues its own **payroll vault** + **invoice vault** through it and is the sole owner of both. No roles, approvers, auditors or disclosures.
- **Full behaviour spec, privacy model, ACL matrix and invariant register:** [`SPEC.md`](SPEC.md).
- **Status:** v2 contracts implemented and tested in Foundry (**51/51 tests**). `VeyroVaults` is **not yet deployed** to BSC Testnet (97); `deployments/97.json` still holds the legacy v1 single-owner deployment until Sprint 2.

## Official token — no mocks in production

Veyro does **not** deploy its own stablecoin or wrapper. Every vault points at the **official Zama-verified confidential token** resolved on-chain from Zama's **Confidential Token Wrappers Registry** (the registry is the source of truth, not a token list).

| Chain | Zama Wrappers Registry | Underlying (ERC-20) | Verified confidential token (ERC-7984) |
|---|---|---|---|
| **BNB Smart Chain Testnet (97)** | `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43` | `USD Coin (Mock)` — `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` | **`cUSDCMock`** — `0xbD875FBC6048461f703691793049Da082CeF9e78` |
| BNB Smart Chain Mainnet (56) — Q1 2027 | configured via env at deploy | official USDC / USDT | resolved from registry (`getConfidentialTokenAddress`) |
| Ethereum Sepolia (11155111) — optional | `0x2f0750Bbb0A246059d80e94c454586a7F27a128e` | `Tether USD (Mock)` — `0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0` | **`cUSDTMock`** — `0x4E7B06D78965594eB5EF5414c357ca21E1554491` |

Token facts worth knowing (as of Dec 2026):
- **Testnets do not carry real Circle USDC / Tether USDT.** Testnet "USDC"/"USDT" are mock ERC-20s; the "official" part is that Zama's registry maps them to a **verified ConfidentialWrapper**. On BSC Testnet the mock USDC exposes a public `mint(address, uint256)`, which is how the app's Funds page hands out test USDC.
- **On BSC Testnet today, Zama lists only one confidential wrapper: `cUSDCMock`.** There is no confidential USDT wrapper on BSC Testnet yet.
- **BSC Mainnet (Q1 2027):** official USDC/USDT confidential wrappers will be resolved from Zama's registry at deploy time with zero contract changes.

## Architecture (`src/`)

| Contract | Role |
|---|---|
| `VeyroVaults.sol` | Holds the immutable token address. `createBusinessVaults()` deploys one `VeyroPayrollVault` and one `VeyroInvoicePay`, both owned by the calling business wallet; registry maps business → vaults; emits `BusinessVaultsCreated`. |
| `VeyroPayrollVault.sol` | Per-business confidential payroll vault. Encrypted gross salaries (`externalEuint64` + ZK input proof) → homomorphic PAYE (`tax = floor(gross × bps / 10 000)`, `net = gross − tax`) → encrypted totals → encrypted budget cap and 1-bit KMS-certified `withinBudget` proof → confidential batch payouts through the ERC-7984 token → encrypted statutory tax escrow. Owner-only `pause` / `unpause` emergency stop. |
| `VeyroInvoicePay.sol` | Per-business confidential accounts-payable vault. Encrypted B2B invoices → homomorphic WHT split → single or batch settlement (max 10, status-atomic) in the ERC-7984 token → encrypted WHT escrow ledger; ERC-7984 receiver hook for funding. Owner-only `pause` / `unpause`. |
| `interfaces/IConfidentialTokenWrappersRegistry.sol` | Minimal interface to Zama's Wrappers Registry used by the deploy script. |

Removed in v2: `VeyroComplianceACL.sol`, auditor grants, selective disclosures, maker/checker operators.

`test/mocks/MockUSDC.sol` and `test/mocks/MockConfidentialWrapper.sol` are **test-only fixtures** for local in-memory Foundry tests (no RPC fork required). They are never deployed to any network.

## Key flows

### 1. A business gets its own vaults (one transaction)

```solidity
VeyroVaults vaults = VeyroVaults(VEYRO_VAULTS_ADDRESS);
(address vault, address invoicePay) = vaults.createBusinessVaults();
// msg.sender is the owner of both contracts
```

### 2. Confidential payroll

1. Business converts test USDC → cUSDCMock with Zama's official wrapper (`approve` + `wrap`, or `transferAndCall`) and sends an encrypted amount to its payroll vault: `cUSDCMock.confidentialTransferAndCall(vault, encryptedAmount, inputProof, "")`.
2. Owner sets an encrypted per-cycle budget cap: `vault.setBudgetCap(externalEuint64 cap, proof)`.
3. Owner creates a run in the browser: the Zama SDK encrypts every gross salary on-device, then `vault.createPayrollRun(runId, label, employees[], externalEuint64 gross[], taxBps[], inputProof)` (one proof covers the batch, max 12 payslips).
4. Owner requests the public 1-bit budget check: `vault.requestBudgetCheck(runId)`.
5. Off-chain: Zama public decryption of the emitted `withinBudget` handle → `(passed, decryptionProof)`.
6. Owner certifies on-chain: `vault.certifyBudget(runId, passed, proof)` — `FHE.checkSignatures` verifies the KMS signature; a forged proof reverts.
7. Owner executes: `vault.executePayrollRun(runId)` → `paymentToken.confidentialTransfer(employee, net)` per payslip and `_taxEscrow += totalTax`.
8. Employees unlock their own payslips with their wallet (EIP-712 user decryption); nobody else can read them.

A run can be cancelled from `CREATED` or `CERTIFIED`; `EXECUTED` is terminal. If the 1-bit proof returns `false`, the run can never execute or be re-certified — it can only be cancelled.

### 3. Confidential B2B bills

1. Business converts USDC → cUSDCMock and sends an encrypted deposit to its invoice vault: `cUSDCMock.confidentialTransfer(invoicePay, encryptedAmount, inputProof)`.
2. Browser encrypts the bill total; `invoicePay.createInvoice(invoiceId, referenceHash, vendor, whtBps, encryptedAmount, inputProof)` computes WHT and net homomorphically.
3. Owner settles: `invoicePay.payInvoice(invoiceId)` or `invoicePay.payInvoiceBatch(invoiceIds[])` (max 10; any non-payable invoice reverts the whole batch). Duplicate invoice reference hashes and duplicate employees in a payroll run are rejected; tax/WHT uses overflow-safe decomposition for the full `euint64` range.
4. Vendor decrypts its own invoice amount/WHT/net; WHT accrues in the encrypted tax escrow ledger. The owner can `remitTax(recipient)` on either vault; the ledger is reduced only by the actual transferred amount, so a short vault leaves escrow intact. Escrow is not segregated from operating funds before remittance.

### 4. Emergency stop

- `vault.pause()` / `invoicePay.pause()` block new runs/invoices and payouts.
- While paused, the owner can still cancel runs/invoices and run the budget-check request/certify steps.
- `unpause()` restores normal operation. Only the business owner can call either.

## Local development

```bash
cd packages/contracts
forge build
forge test              # 51 tests, ~11s
npm run export-abis     # writes abis/{VeyroVaults,VeyroPayrollVault,VeyroInvoicePay,IConfidentialTokenWrappersRegistry}.json
```

Tests use `@fhevm/forge`'s `TestFhevm` (in-memory FHEVM host) with real encrypted inputs, KMS public-decryption proofs and ACL permission checks.

| Suite | Tests | Covers |
|---|---|---|
| `test/VeyroVaults.t.sol` | 6 | `VeyroVaults` deployment, one pair per business, ownership, registry, event, end-to-end payroll + invoice through business vaults, cross-business isolation |
| `test/VeyroPayrollVault.t.sol` | 24 | homomorphic PAYE, input validation, ACL isolation, owner-only matrix, budget proof (pass / fail / forged / replay), execution + escrow, multi-run invariants, fuzz tax math, pause rules, ERC-7984 receiver hook, duplicate employee, tax remit success/short, full-range tax fuzz |
| `test/VeyroInvoicePay.t.sol` | 22 | homomorphic WHT, validation, ACL isolation, owner-only matrix, single + atomic batch settlement, cancellation rules, escrow invariant, 0% / 100% boundaries, full-range fuzz WHT math, pause rules, duplicate reference, batch bound, receiver hook, tax remit success/short |
| `test/ConfidentialToken.t.sol` | 8 | test-fixture wrapper: wrap, confidential transfer, insufficient balance, public-decrypt unwrap, faucet cooldown |

Contract sizes must be re-measured with Foundry after the latest source changes (EIP-170 limit 24,576 B); previously measured `VeyroVaults` was 21,154 B.

## Deploy to BNB Smart Chain Testnet (Chain ID 97)

The deploy wallet needs tBNB for gas (deploying `VeyroVaults` costs a few million gas; the script requires ≥ 0.01 tBNB).

```bash
cd packages/contracts
# packages/contracts/.env: BSC_TESTNET_RPC_URL, DEPLOYER_PRIVATE_KEY
node scripts/deploy.mjs      # resolves the Zama-verified token, deploys VeyroVaults, writes deployments/97.json
```

Or with Foundry:

```bash
forge script script/DeployVeyro.s.sol:DeployVeyro --rpc-url $BSC_TESTNET_RPC_URL --private-key $DEPLOYER_PRIVATE_KEY --broadcast
```

`scripts/deploy.mjs` resolves `cUSDCMock` from Zama's Wrappers Registry, requires the wrapper to be valid and unrevoked, deploys `VeyroVaults`, and writes the manifest in the v2 schema (`veyroVaults`, `txHashes.veyroVaults`, `blocks.veyroVaults`, `links.explorer`). Verify source on BscScan after deployment (`forge verify-contract`).

## Contract addresses (Zama host, resolved automatically)

`ZamaMultiChainConfig` resolves via `block.chainid` (`@fhevm/solidity/config/ZamaConfig.sol`):
- BNB Smart Chain Testnet (97): `ACL 0x9Adac…ac36`, `FHEVMExecutor 0x24f6…ce08`, `KMSVerifier 0x1F7C…cdcB`
- BNB Smart Chain Mainnet (56): `ACL 0xf54F…5bc9`, `FHEVMExecutor 0x2bD8…db25`, `KMSVerifier 0x3895…a06F`

## Security notes

- Every state-changing function is `onlyOwner`; ownership is the business wallet itself. No admin can act for another business.
- State is updated before external token calls (checks-effects-interactions); batch status changes revert atomically.
- Handles are ACL-scoped per party with staged recipient access (see `SPEC.md` §6): owner-only at creation, employee/vendor only after execution/payment. Public decryption is limited to two 1-bit results per obligation: budget (payroll) and solvency. Invoice `referenceHash` is a salted commitment; the salt stays off-chain.
- **Solvency certificate:** `paymentToken.confidentialTransfer` silently transfers `0` on insufficient balance (ERC-7984 semantics), so `executePayrollRun`/`payInvoice`/`payInvoiceBatch` require a passing solvency certificate. `requestSolvencyCheck` computes the encrypted bit `balance >= gross + reservedGross + taxEscrow` in `euint128` (no wrap) against the vault's own token balance handle (the token ACLs the balance to the vault when crediting it) and makes only that bit publicly decryptable; `certifySolvency` verifies the KMS proof, and on `true` atomically reserves the gross amount and advances the solvency epoch, invalidating pending certificates computed against the old reservation total. Execution consumes the reservation, cancellation releases it, a `false` certificate can be re-requested after funding, and batch payment requires one reservation per invoice (their sum is the batch reservation). Already-deployed vaults do not gain this (or `remitTax`, staged ACL, guards) until new vaults are created from a redeployed factory.
- KMS public decryption proofs are verified on-chain; budget certification is single-use per run, and a passing solvency certificate cannot replay.
- The current deployment has not been audited by a third party; `SPEC.md` §7 tracks invariants covered by tests.
