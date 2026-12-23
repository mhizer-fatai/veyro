// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

import {MockUSDT} from "../src/MockUSDT.sol";
import {VeyroUSD} from "../src/VeyroUSD.sol";
import {VeyroComplianceACL} from "../src/VeyroComplianceACL.sol";
import {VeyroPayrollVault} from "../src/VeyroPayrollVault.sol";
import {VeyroInvoicePay} from "../src/VeyroInvoicePay.sol";

/**
 * @title DeployVeyro
 * @notice Deploys the full Veyro confidential finance suite.
 *
 * @dev Usage (BNB Smart Chain Testnet, chain ID 97):
 *      forge script script/DeployVeyro.s.sol:DeployVeyro \
 *        --rpc-url $BSC_TESTNET_RPC_URL \
 *        --private-key $DEPLOYER_PRIVATE_KEY \
 *        --broadcast --verify
 *
 *      Optional env vars:
 *        USDT_ADDRESS    - reuse an existing BEP-20/USDT instead of deploying MockUSDT
 *        VEYRO_OWNER     - treasury owner address (default: deployer)
 */
contract DeployVeyro is Script {
    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        address owner = vm.envOr("VEYRO_OWNER", deployer);
        address existingUnderlying = vm.envOr("USDT_ADDRESS", address(0));

        vm.startBroadcast(pk);

        IERC20 usdt;
        if (existingUnderlying == address(0)) {
            usdt = IERC20(address(new MockUSDT()));
        } else {
            usdt = IERC20(existingUnderlying);
        }

        VeyroUSD cUSDT = new VeyroUSD(
            usdt,
            "Veyro Confidential USDT",
            "cUSDT",
            "https://veyro.xyz/cusdt"
        );
        VeyroComplianceACL acl = new VeyroComplianceACL();
        VeyroPayrollVault vault = new VeyroPayrollVault(IERC7984(address(cUSDT)), acl, owner);
        VeyroInvoicePay invoicePay = new VeyroInvoicePay(IERC7984(address(cUSDT)), acl, owner);

        vm.stopBroadcast();

        console2.log("chainId          :", block.chainid);
        console2.log("deployer         :", deployer);
        console2.log("owner            :", owner);
        console2.log("underlying USDT  :", address(usdt));
        console2.log("VeyroUSD (cUSDT) :", address(cUSDT));
        console2.log("VeyroComplianceACL:", address(acl));
        console2.log("VeyroPayrollVault:", address(vault));
        console2.log("VeyroInvoicePay  :", address(invoicePay));

        // Persist deployment manifest for backend + SDK consumption.
        string memory key = "veyro";
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeUint(key, "deployedAt", block.timestamp);
        vm.serializeAddress(key, "deployer", deployer);
        vm.serializeAddress(key, "owner", owner);
        vm.serializeAddress(key, "underlyingToken", address(usdt));
        vm.serializeAddress(key, "veyroUSD", address(cUSDT));
        vm.serializeAddress(key, "complianceACL", address(acl));
        vm.serializeAddress(key, "payrollVault", address(vault));
        string memory json = vm.serializeAddress(key, "invoicePay", address(invoicePay));

        string memory path = string.concat("deployments/", vm.toString(block.chainid), ".json");
        vm.writeJson(json, path);
        console2.log("manifest written :", path);
    }
}
