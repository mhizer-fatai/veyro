// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/**
 * @title  VeyroUSD (cUSDT)
 * @notice ERC-7984 confidential stablecoin wrapping a 6-decimal BEP-20 stablecoin (e.g. USDT / MockUSDT).
 *         Balances and transfer amounts are encrypted as `euint64`; sender/recipient addresses stay public.
 * @dev    Inherits `ZamaMultiChainConfig` so coprocessor addresses resolve dynamically by chain ID:
 *         BNB Smart Chain Testnet (97), BNB Smart Chain Mainnet (56), local dev (31337), and others.
 *
 *         Wrap (public -> confidential):   `wrap(to, amount)` or ERC-1363 `underlying.transferAndCall(wrapper, amount, data)`
 *         Transfer (confidential):         `confidentialTransfer` / `confidentialTransferFrom` (ERC-7984)
 *         Unwrap (confidential -> public): `unwrap(...)` then KMS public decryption + `finalizeUnwrap(...)`
 */
contract VeyroUSD is ERC7984ERC20Wrapper, ZamaMultiChainConfig {
    constructor(
        IERC20 underlying_,
        string memory name_,
        string memory symbol_,
        string memory contractURI_
    ) ERC7984ERC20Wrapper(underlying_) ERC7984(name_, symbol_, contractURI_) {}
}
