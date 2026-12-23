#!/usr/bin/env node
/**
 * Veyro contract deployer (viem) — fallback for environments where `forge script --broadcast`
 * hits RPC timeouts. Uses the exact same compiled Foundry artifacts from `out/`.
 *
 * Usage: node scripts/deploy.mjs
 * Reads DEPLOYER_PRIVATE_KEY, VEYRO_OWNER, BSC_TESTNET_RPC_URL from packages/contracts/.env
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { createPublicClient, createWalletClient, http, formatEther, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
config({ path: join(root, ".env") });

const RPC = process.env.BSC_TESTNET_RPC_URL || "https://bsc-testnet.drpc.org";
const PK = process.env.DEPLOYER_PRIVATE_KEY;
if (!PK || !PK.startsWith("0x")) {
  console.error("DEPLOYER_PRIVATE_KEY missing in packages/contracts/.env");
  process.exit(1);
}

const REGISTRY = "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43";
const UNDERLYING_USDC = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";

const transport = http(RPC, { timeout: 60_000, retryCount: 4, retryDelay: 1_500 });
const publicClient = createPublicClient({ chain: bscTestnet, transport });
const account = privateKeyToAccount(PK);
const walletClient = createWalletClient({ account, chain: bscTestnet, transport });

function artifact(name) {
  const file = join(root, "out", `${name}.sol`, `${name}.json`);
  if (!existsSync(file)) throw new Error(`Missing artifact ${file} — run "forge build" first`);
  const json = JSON.parse(readFileSync(file, "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object };
}

async function deploy(name, args = []) {
  const { abi, bytecode } = artifact(name);
  console.log(`\n→ Deploying ${name} ...`);
  const hash = await walletClient.deployContract({ abi, bytecode, args });
  console.log(`  tx: ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error(`${name} deployment reverted (${hash})`);
  console.log(`  ${name}: ${receipt.contractAddress}  (block ${receipt.blockNumber}, gas ${receipt.gasUsed})`);
  return { address: receipt.contractAddress, txHash: hash };
}

const chainId = await publicClient.getChainId();
if (chainId !== 97) throw new Error(`Expected BSC Testnet (97), got ${chainId}`);

const owner = (process.env.VEYRO_OWNER || account.address).trim();
const balance = await publicClient.getBalance({ address: account.address });
console.log(`Deployer : ${account.address}`);
console.log(`Owner    : ${owner}`);
console.log(`Balance  : ${formatEther(balance)} tBNB   (chain ${chainId})`);
if (balance < parseEther("0.002")) throw new Error("Deployer balance too low for deployment");

// 1) Resolve official Zama-verified confidential token from the on-chain registry.
const [isValid, confidentialToken] = await publicClient.readContract({
  address: REGISTRY,
  abi: artifact("IConfidentialTokenWrappersRegistry").abi,
  functionName: "getConfidentialTokenAddress",
  args: [UNDERLYING_USDC],
});
console.log(`\nRegistry : ${REGISTRY}`);
console.log(`Underlying USDCMock: ${UNDERLYING_USDC}`);
console.log(`Confidential token : ${confidentialToken}  (isValid=${isValid})`);
if (!isValid || confidentialToken === "0x0000000000000000000000000000000000000000") {
  throw new Error("Underlying token has no valid Zama confidential wrapper");
}

// 2) Deploy production contracts sequentially.
const acl = await deploy("VeyroComplianceACL");
const vault = await deploy("VeyroPayrollVault", [confidentialToken, acl.address, owner]);
const invoicePay = await deploy("VeyroInvoicePay", [confidentialToken, acl.address, owner]);

// 3) Persist manifest.
const manifest = {
  chainId,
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
  },
};
const outDir = join(root, "deployments");
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `${chainId}.json`);
writeFileSync(outFile, JSON.stringify(manifest, null, 2));
console.log(`\n✅ Deployment complete. Manifest: ${outFile}`);
console.log(JSON.stringify(manifest, null, 2));
