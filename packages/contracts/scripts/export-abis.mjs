#!/usr/bin/env node
/**
 * Exports compiled Foundry ABIs from `out/` into `abis/` for the backend and SDK packages.
 *
 * Usage: npm run export-abis  (from packages/contracts)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const outDir = join(root, "out");
const abiDir = join(root, "abis");

const contracts = [
  "VeyroComplianceACL",
  "VeyroPayrollVault",
  "VeyroInvoicePay",
  "IConfidentialTokenWrappersRegistry",
];

if (!existsSync(abiDir)) mkdirSync(abiDir, { recursive: true });

const index = {};

for (const name of contracts) {
  const artifactPath = join(outDir, `${name}.sol`, `${name}.json`);
  if (!existsSync(artifactPath)) {
    console.warn(`[skip] artifact not found: ${artifactPath} — run "forge build" first`);
    continue;
  }
  const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
  const abi = artifact.abi;
  const outFile = join(abiDir, `${name}.json`);
  writeFileSync(outFile, JSON.stringify(abi, null, 2));
  index[name] = `abis/${name}.json`;
  console.log(`[ok] ${name} -> ${outFile} (${abi.length} entries)`);
}

writeFileSync(join(abiDir, "index.json"), JSON.stringify(index, null, 2));
console.log(`[ok] wrote ${join(abiDir, "index.json")}`);
