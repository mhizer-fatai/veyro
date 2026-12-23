// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/**
 * @title  MockConfidentialWrapper
 * @notice TEST-ONLY fixture mirroring Zama's official ConfidentialWrapper (ERC-7984) so local
 *         in-memory Foundry tests can exercise the full wrap / transfer / unwrap lifecycle.
 *
 * @dev    Production deployments DO NOT deploy this contract. Veyro consumes the official
 *         Zama-registry-verified confidential token:
 *           - BNB Smart Chain Testnet (97): cUSDCMock 0xbD875FBC6048461f703691793049Da082CeF9e78
 *           - BNB Smart Chain Mainnet (56, Q1 2027): official cUSDC / cUSDT from the registry
 */
contract MockConfidentialWrapper is ERC7984ERC20Wrapper, ZamaMultiChainConfig {
    constructor(
        IERC20 underlying_,
        string memory name_,
        string memory symbol_,
        string memory contractURI_
    ) ERC7984ERC20Wrapper(underlying_) ERC7984(name_, symbol_, contractURI_) {}
}
