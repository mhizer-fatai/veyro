#!/usr/bin/env node
/**
 * Veyro deploy finisher — replaces stuck 0.1 gwei pending txs with properly priced (1 gwei)
 * legacy transactions from nonce 0 and deploys the three production contracts.
 *
 * Usage: node scripts/finish-deploy.mjs
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { createPublicClient, createWalletClient, http, formatEther, parseGwei } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
config({ path: join(root, ".env") });

const RPCS = [
  "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "https://bsc-testnet.publicnode.com",
];
const REGISTRY = "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43";
const UNDERLYING_USDC = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
const GAS_PRICE = parseGwei("1"); // legacy 1 gwei — well above the 0.11 gwei seen in recent blocks
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PK = process.env.DEPLOYER_PRIVATE_KEY;
if (!PK || !PK.startsWith("0x")) throw new Error("DEPLOYER_PRIVATE_KEY missing in .env");
const account = privateKeyToAccount(PK);
const owner = (process.env.VEYRO_OWNER || account.address).trim();

const publicClients = RPCS.map((url) =>
  createPublicClient({ chain: bscTestnet, transport: http(url, { timeout: 30_000, retryCount: 0 }) }),
);
const walletClients = RPCS.map((url) =>
  createWalletClient({ account, chain: bscTestnet, transport: http(url, { timeout: 30_000, retryCount: 0 }) }),
);

function artifact(name) {
  const file = join(root, "out", `${name}.sol`, `${name}.json`);
  if (!existsSync(file)) throw new Error(`Missing artifact ${file}`);
  const json = JSON.parse(readFileSync(file, "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object };
}

async function confirmedNonce() {
  for (const c of publicClients) {
    try {
      return await c.getTransactionCount({ address: account.address, blockTag: "latest" });
    } catch (e) { /* try next rpc */ }
  }
  throw new Error("Could not read nonce from any RPC");
}

async function getCode(address) {
  for (const c of publicClients) {
    try {
      return await c.getCode({ address });
    } catch (e) { /* try next rpc */ }
  }
  throw new Error("Could not read code from any RPC");
}

async function broadcast(label, buildTx) {
  let lastErr;
  for (let i = 0; i < walletClients.length; i++) {
    try {
      const hash = await buildTx(walletClients[i]);
      console.log(`  [${label}] broadcast via ${RPCS[i]}: ${hash}`);
      return hash;
    } catch (e) {
      lastErr = e;
      console.log(`  [${label}] rpc ${RPCS[i]} failed: ${(e.shortMessage || e.message || String(e)).slice(0, 140)}`);
    }
  }
  throw new Error(`[${label}] all RPCs failed: ${lastErr}`);
}

async function waitReceipt(hash, label) {
  const deadline = Date.now() + 240_000;
  let tick = 0;
  while (Date.now() < deadline) {
    const c = publicClients[tick % publicClients.length];
    tick++;
    try {
      const r = await c.getTransactionReceipt({ hash });
      if (r) return r;
    } catch (e) { /* not mined yet / rpc hiccup */ }
    await sleep(2500);
  }
  throw new Error(`[${label}] receipt timeout for ${hash}`);
}

async function deploy(name, args, nonce) {
  const { abi, bytecode } = artifact(name);
  console.log(`\n→ ${name} (nonce ${nonce})`);
  const hash = await broadcast(name, (wc) =>
    wc.deployContract({ abi, bytecode, args, nonce, gasPrice: GAS_PRICE }),
  );
  const receipt = await waitReceipt(hash, name);
  if (receipt.status !== "success") throw new Error(`${name} reverted (${hash})`);
  console.log(`  ✅ ${name} at ${receipt.contractAddress} (block ${receipt.blockNumber}, gas ${receipt.gasUsed})`);
  return { address: receipt.contractAddress, txHash: hash, blockNumber: Number(receipt.blockNumber), gasUsed: receipt.gasUsed };
}

// ---------------------------------------------------------------------------

const startNonce = await confirmedNonce();
const balance = await publicClients[0].getBalance({ address: account.address });
console.log(`Deployer : ${account.address}`);
console.log(`Balance  : ${formatEther(balance)} tBNB`);
console.log(`Nonce    : ${startNonce} (confirmed)`);
console.log(`Gas price: ${GAS_PRICE} wei (legacy)`);

// Safety: if the previously stuck txs somehow mined, stop and report.
if (startNonce !== 0) {
  throw new Error(`Expected confirmed nonce 0 (stuck txs not mined), got ${startNonce}. Inspect chain state first.`);
}

const { abi: regAbi } = artifact("IConfidentialTokenWrappersRegistry");
const [isValid, confidentialToken] = await publicClients[0].readContract({
  address: REGISTRY,
  abi: regAbi,
  functionName: "getConfidentialTokenAddress",
  args: [UNDERLYING_USDC],
});
console.log(`Zama registry → ${confidentialToken} (isValid=${isValid})`);
if (!isValid) throw new Error("Registry pair invalid");

const acl = await deploy("VeyroComplianceACL", [], 0);
const vault = await deploy("VeyroPayrollVault", [confidentialToken, acl.address, owner], 1);
const invoicePay = await deploy("VeyroInvoicePay", [confidentialToken, acl.address, owner], 2);

// Replace the stuck nonce-3 tx (earlier viem ACL deploy attempt) with a 0-value self-transfer.
console.log("\n→ Cancelling stuck nonce 3 with 0-value self-transfer");
const cancelHash = await broadcast("cancel-nonce3", (wc) =>
  wc.sendTransaction({ to: account.address, value: 0n, nonce: 3, gas: 21_000n, gasPrice: GAS_PRICE }),
);
const cancelReceipt = await waitReceipt(cancelHash, "cancel-nonce3");
console.log(`  ✅ nonce 3 cleared (status ${cancelReceipt.status}, gas ${cancelReceipt.gasUsed})`);

// Verify deployed bytecode
for (const [name, addr] of [["ACL", acl.address], ["Vault", vault.address], ["InvoicePay", invoicePay.address]]) {
  const code = await getCode(addr);
  console.log(`Code check ${name}: ${code.length > 2 ? "OK" : "MISSING"} (${(code.length - 2) / 2} bytes)`);
  if (code.length <= 2) throw new Error(`No code at ${name} ${addr}`);
}

// Sanity reads
const vaultOwner = await publicClients[0].readContract({ address: vault.address, abi: artifact("VeyroPayrollVault").abi, functionName: "owner" });
const vaultToken = await publicClients[0].readContract({ address: vault.address, abi: artifact("VeyroPayrollVault").abi, functionName: "paymentToken" });
console.log(`\nVault.owner()       = ${vaultOwner}`);
console.log(`Vault.paymentToken()= ${vaultToken}`);

// Manifest
const manifest = {
  chainId: 97,
  deployedAt: Math.floor(Date.now() / 1000),
  deployer: account.address,
  owner,
  wrapperRegistry: REGISTRY,
  underlyingToken: UNDERLYING_USDC,
  confidentialToken,
  complianceACL: acl.address,
  payrollVault: vault.address,
  invoicePay: invoicePay.address,
  txHashes: {
    complianceACL: acl.txHash,
    payrollVault: vault.txHash,
    invoicePay: invoicePay.txHash,
    cancelNonce3: cancelHash,
  },
};
const outDir = join(root, "deployments");
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, "97.json");
writeFileSync(outFile, JSON.stringify(manifest, null, 2));
console.log(`\n✅ Manifest written: ${outFile}`);
console.log(JSON.stringify(manifest, null, 2));
