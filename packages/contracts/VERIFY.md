# Verifying `VeyroVaults` on BscScan (testnet)

Contract: `0x663e397e532691b742774613340adf370fd0890c` (BSC Testnet, chain 97)
Source: `src/VeyroVaults.sol` · contract name `VeyroVaults`
Constructor: `constructor(IERC7984 paymentToken_)` with
`paymentToken_ = 0xbD875FBC6048461f703691793049Da082CeF9e78` (cUSDCMock)

Compiler settings are taken from `foundry.toml`: solc **0.8.27**, optimizer **200 runs**, evm **cancun**.

ABI-encoded constructor argument (paste exactly):

```
0x000000000000000000000000bd875fbc6048461f703691793049da082cef9e78
```

## Option A — BscScan website, no API key (Standard-Json-Input)

1. Create the input file locally:

   ```bash
   cd packages/contracts
   forge verify-contract 0x663e397e532691b742774613340adf370fd0890c \
     src/VeyroVaults.sol:VeyroVaults --chain 97 \
     --constructor-args 0x000000000000000000000000bd875fbc6048461f703691793049da082cef9e78 \
     --show-standard-json-input > veyro-vaults-standard-json.json
   ```

   The file is about 1.5 MB and already contains every imported source (OpenZeppelin, FHEVM, the two vault contracts) and the compiler settings.

2. Open <https://testnet.bscscan.com/address/0x663e397e532691b742774613340adf370fd0890c#code>, click **Verify & Publish**.
3. Choose **Solidity (Standard-Json-Input)**, upload `veyro-vaults-standard-json.json` as the JSON input.
4. Contract name: `VeyroVaults` (the file is `src/VeyroVaults.sol`).
5. Constructor arguments: paste the ABI-encoded value above (if the form asks for "Constructor Arguments ABI-encoded").
6. Compiler / optimization / EVM version: `0.8.27` / enabled, `200` runs / `cancun` (the JSON already says so; pick the same if the form asks).
7. Submit. BscScan answers with a success message and a "Similar Match" / source view on the contract page.

## Option B — command line with an Etherscan V2 API key

Get a free API key at <https://etherscan.io/apis> (Etherscan V2 keys work for BscScan too), then:

```bash
cd packages/contracts
forge verify-contract 0x663e397e532691b742774613340adf370fd0890c \
  src/VeyroVaults.sol:VeyroVaults --chain 97 \
  --verifier etherscan --verifier-url "https://api.etherscan.io/v2/api?chainid=97" \
  --etherscan-api-key <YOUR_KEY> \
  --constructor-args 0x000000000000000000000000bd875fbc6048461f703691793049da082cef9e78 \
  --watch
```

## Notes

- Only `VeyroVaults` needs publishing: each business's payroll and bills vaults are instances it deploys at runtime (`payrollVaultOf` / `invoicePayOf`). Their source is compiled into the verified factory.
- If verification fails with "bytecode does not match", check that solc is 0.8.27, optimizer 200 runs and evm cancun — the same settings as `foundry.toml` and the deployment in `deployments/97.json`.
