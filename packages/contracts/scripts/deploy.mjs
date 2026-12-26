#!/usr/bin/env node
/**
 * Veyro vaults deployer (viem) — deploys VeyroVaults against the Zama-verified ERC-7984 token
 * resolved from Zama's on-chain Wrappers Registry, and writes deployments/97.json.
 *
 * Usage: node scripts/deploy.mjs
 * Reads DEPLOYER_PRIVATE_KEY, BSC_TESTNET_RPC_URL from packages/contracts/.env
 * Optional: VEYRO_RPC_URL, WRAPPER_REGISTRY, UNDERLYING_TOKEN_ADDRESS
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

const RPC = process.env.VEYRO_RPC_URL || process.env.BSC_TESTNET_RPC_URL || "https://bsc-testnet-rpc.publicnode.com";
const PK = process.env.DEPLOYER_PRIVATE_KEY;
if (!PK || !PK.startsWith("0x")) {
  console.error("DEPLOYER_PRIVATE_KEY missing in packages/contracts/.env");
  process.exit(1);
}

const REGISTRY = process.env.WRAPPER_REGISTRY || "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43";
const UNDERLYING_USDC = process.env.UNDERLYING_TOKEN_ADDRESS || "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
const EXPLORER = "https://testnet.bscscan.com";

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
  console.log(`\n-> Deploying ${name} ...`);
  const hash = await walletClient.deployContract({ abi, bytecode, args });
  console.log(`  tx: ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error(`${name} deployment reverted (${hash})`);
  console.log(`  ${name}: ${receipt.contractAddress}  (block ${receipt.blockNumber}, gas ${receipt.gasUsed})`);
  return { address: receipt.contractAddress, txHash: hash, blockNumber: Number(receipt.blockNumber) };
}

const chainId = await publicClient.getChainId();
if (chainId !== 97) throw new Error(`Expected BSC Testnet (97), got ${chainId}`);

const balance = await publicClient.getBalance({ address: account.address });
console.log(`Deployer : ${account.address}`);
console.log(`Balance  : ${formatEther(balance)} tBNB   (chain ${chainId})`);
if (balance < parseEther("0.01")) {
  throw new Error("Deployer balance below 0.01 tBNB — top up from a BSC testnet faucet before deploying VeyroVaults");
}

// 1) Resolve the official Zama-verified confidential token from the on-chain registry.
const registryAbi = artifact("IConfidentialTokenWrappersRegistry").abi;
const [isValid, confidentialToken] = await publicClient.readContract({
  address: REGISTRY,
  abi: registryAbi,
  functionName: "getConfidentialTokenAddress",
  args: [UNDERLYING_USDC],
});
const wrapperValid = await publicClient.readContract({
  address: REGISTRY,
  abi: registryAbi,
  functionName: "isConfidentialTokenValid",
  args: [confidentialToken],
});
console.log(`\nRegistry  : ${REGISTRY}`);
console.log(`Underlying: ${UNDERLYING_USDC}`);
console.log(`Confidential token: ${confidentialToken}  (isValid=${isValid}, wrapperValid=${wrapperValid})`);
if (!isValid || !wrapperValid || confidentialToken === "0x0000000000000000000000000000000000000000") {
  throw new Error("Underlying token has no valid, unrevoked Zama confidential wrapper");
}

// 2) Deploy VeyroVaults. Businesses issue their own vault pair through it.
const vaults = await deploy("VeyroVaults", [confidentialToken]);

// 3) Persist the manifest for backend + UI consumption.
const manifest = {
  chainId,
  network: "BNB Smart Chain Testnet",
  deployedAt: Math.floor(Date.now() / 1000),
  deployer: account.address,
  wrapperRegistry: REGISTRY,
  underlyingToken: UNDERLYING_USDC,
  confidentialToken,
  veyroVaults: vaults.address,
  txHashes: { veyroVaults: vaults.txHash },
  blocks: { veyroVaults: vaults.blockNumber },
  links: { explorer: EXPLORER },
};
const outDir = join(root, "deployments");
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `${chainId}.json`);
writeFileSync(outFile, JSON.stringify(manifest, null, 2));
console.log(`\nDeployment complete. Manifest: ${outFile}`);
console.log(JSON.stringify(manifest, null, 2));
