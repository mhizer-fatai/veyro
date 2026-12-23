// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Script, console2} from "forge-std/Script.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

import {VeyroComplianceACL} from "../src/VeyroComplianceACL.sol";
import {VeyroPayrollVault} from "../src/VeyroPayrollVault.sol";
import {VeyroInvoicePay} from "../src/VeyroInvoicePay.sol";
import {IConfidentialTokenWrappersRegistry} from "../src/interfaces/IConfidentialTokenWrappersRegistry.sol";

/**
 * @title DeployVeyro
 * @notice Deploys the Veyro confidential finance suite against the official Zama-verified
 *         confidential token resolved from Zama's on-chain Wrappers Registry.
 *
 *         No mock tokens are deployed. The script:
 *           1. Reads Zama's ConfidentialTokenWrappersRegistry for the target chain.
 *           2. Resolves `getConfidentialTokenAddress(underlyingToken)` and requires `isValid == true`.
 *           3. Deploys VeyroComplianceACL, VeyroPayrollVault and VeyroInvoicePay pointed at that
 *              verified ERC-7984 wrapper.
 *
 * @dev Usage (BNB Smart Chain Testnet, chain ID 97):
 *      forge script script/DeployVeyro.s.sol:DeployVeyro \
 *        --rpc-url $BSC_TESTNET_RPC_URL \
 *        --private-key $DEPLOYER_PRIVATE_KEY \
 *        --broadcast --verify
 *
 *      Defaults on BSC Testnet (97):
 *        registry   : 0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43 (Zama Wrappers Registry)
 *        underlying : 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC (USD Coin (Mock))
 *        resolved   : 0xbD875FBC6048461f703691793049Da082CeF9e78 (cUSDCMock, ERC-7984)
 *
 *      Optional env vars:
 *        VEYRO_OWNER              - treasury owner address (default: deployer)
 *        WRAPPER_REGISTRY         - override Zama registry address
 *        UNDERLYING_TOKEN_ADDRESS - override underlying ERC-20 (e.g. official USDT when a
 *                                   registry-verified confidential wrapper exists for it)
 */
contract DeployVeyro is Script {
    address internal constant BSC_TESTNET_WRAPPERS_REGISTRY = 0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43;
    address internal constant BSC_TESTNET_UNDERLYING_USDC = 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC;

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        address owner = vm.envOr("VEYRO_OWNER", deployer);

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

        VeyroComplianceACL acl = new VeyroComplianceACL();
        VeyroPayrollVault vault = new VeyroPayrollVault(IERC7984(confidentialToken), acl, owner);
        VeyroInvoicePay invoicePay = new VeyroInvoicePay(IERC7984(confidentialToken), acl, owner);

        vm.stopBroadcast();

        console2.log("chainId             :", block.chainid);
        console2.log("deployer            :", deployer);
        console2.log("owner               :", owner);
        console2.log("wrapper registry    :", registry);
        console2.log("underlying token    :", underlying);
        console2.log("confidential token  :", confidentialToken);
        console2.log("VeyroComplianceACL  :", address(acl));
        console2.log("VeyroPayrollVault   :", address(vault));
        console2.log("VeyroInvoicePay     :", address(invoicePay));

        // Persist deployment manifest for backend + SDK consumption.
        string memory key = "veyro";
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeUint(key, "deployedAt", block.timestamp);
        vm.serializeAddress(key, "deployer", deployer);
        vm.serializeAddress(key, "owner", owner);
        vm.serializeAddress(key, "wrapperRegistry", registry);
        vm.serializeAddress(key, "underlyingToken", underlying);
        vm.serializeAddress(key, "confidentialToken", confidentialToken);
        vm.serializeAddress(key, "complianceACL", address(acl));
        vm.serializeAddress(key, "payrollVault", address(vault));
        string memory json = vm.serializeAddress(key, "invoicePay", address(invoicePay));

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
