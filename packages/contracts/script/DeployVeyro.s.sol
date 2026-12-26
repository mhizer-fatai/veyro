// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Script, console2} from "forge-std/Script.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

import {VeyroFactory} from "../src/VeyroFactory.sol";
import {IConfidentialTokenWrappersRegistry} from "../src/interfaces/IConfidentialTokenWrappersRegistry.sol";

/**
 * @title DeployVeyro
 * @notice Deploys the VeyroFactory against the official Zama-verified confidential token resolved
 *         from Zama's on-chain Wrappers Registry. Every business then deploys its own payroll +
 *         invoice vaults through the factory, owned by the business wallet.
 *
 *         No mock tokens are deployed. The script:
 *           1. Reads Zama's ConfidentialTokenWrappersRegistry for the target chain.
 *           2. Resolves `getConfidentialTokenAddress(underlyingToken)` and requires a valid, unrevoked wrapper.
 *           3. Deploys VeyroFactory pointed at that verified ERC-7984 wrapper.
 *
 * @dev Usage (BNB Smart Chain Testnet, chain ID 97):
 *      forge script script/DeployVeyro.s.sol:DeployVeyro \
 *        --rpc-url $BSC_TESTNET_RPC_URL \
 *        --private-key $DEPLOYER_PRIVATE_KEY \
 *        --broadcast
 *
 *      Prefer `node scripts/deploy.mjs` when a full manifest with block numbers and tx hashes is needed
 *      (the viem deployer writes the same factory deployment plus `blocks`, `txHashes` and `links`).
 *
 *      Defaults on BSC Testnet (97):
 *        registry   : 0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43 (Zama Wrappers Registry)
 *        underlying : 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC (USD Coin (Mock))
 *        resolved   : 0xbD875FBC6048461f703691793049Da082CeF9e78 (cUSDCMock, ERC-7984)
 *
 *      Optional env vars:
 *        WRAPPER_REGISTRY         - override Zama registry address
 *        UNDERLYING_TOKEN_ADDRESS - override underlying ERC-20
 */
contract DeployVeyro is Script {
    address internal constant BSC_TESTNET_WRAPPERS_REGISTRY = 0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43;
    address internal constant BSC_TESTNET_UNDERLYING_USDC = 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC;

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);

        (address registry, address underlying) = _resolveChainConfig();

        IConfidentialTokenWrappersRegistry wrappersRegistry = IConfidentialTokenWrappersRegistry(registry);
        (bool isValid, address confidentialToken) = wrappersRegistry.getConfidentialTokenAddress(underlying);
        require(
            isValid && confidentialToken != address(0),
            "DeployVeyro: underlying has no valid Zama confidential wrapper"
        );
        require(
            wrappersRegistry.isConfidentialTokenValid(confidentialToken),
            "DeployVeyro: Zama confidential wrapper is revoked"
        );

        vm.startBroadcast(pk);

        VeyroFactory factory = new VeyroFactory(IERC7984(confidentialToken));

        vm.stopBroadcast();

        console2.log("chainId             :", block.chainid);
        console2.log("deployer            :", deployer);
        console2.log("wrapper registry    :", registry);
        console2.log("underlying token    :", underlying);
        console2.log("confidential token  :", confidentialToken);
        console2.log("VeyroFactory        :", address(factory));

        // Persist manifest for backend + UI consumption (node scripts/deploy.mjs adds blocks/txHashes/links).
        string memory key = "veyro";
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeUint(key, "deployedAt", block.timestamp);
        vm.serializeAddress(key, "deployer", deployer);
        vm.serializeAddress(key, "wrapperRegistry", registry);
        vm.serializeAddress(key, "underlyingToken", underlying);
        vm.serializeAddress(key, "confidentialToken", confidentialToken);
        string memory json = vm.serializeAddress(key, "factory", address(factory));

        string memory path = string.concat("deployments/", vm.toString(block.chainid), ".json");
        vm.writeJson(json, path);
        console2.log("manifest written    :", path);
    }

    /// @dev Resolves the Zama wrappers registry + underlying ERC-20 for the current chain.
    function _resolveChainConfig() internal view returns (address registry, address underlying) {
        if (block.chainid == 97) {
            // BSC Testnet: Zama registry lists cUSDCMock as the verified wrapper for USD Coin (Mock).
            // (No Zama confidential USDT wrapper is listed on BSC Testnet as of Dec 2026.)
            registry = vm.envOr("WRAPPER_REGISTRY", BSC_TESTNET_WRAPPERS_REGISTRY);
            underlying = vm.envOr("UNDERLYING_TOKEN_ADDRESS", BSC_TESTNET_UNDERLYING_USDC);
        } else {
            // Other chains (e.g. BSC Mainnet 56 at Q1 2027): configure explicitly.
            registry = vm.envAddress("WRAPPER_REGISTRY");
            underlying = vm.envAddress("UNDERLYING_TOKEN_ADDRESS");
        }
    }
}
