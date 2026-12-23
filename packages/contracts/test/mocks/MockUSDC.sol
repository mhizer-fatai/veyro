// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC1363} from "@openzeppelin/contracts/token/ERC20/extensions/ERC1363.sol";

/**
 * @title  MockUSDC
 * @notice TEST-ONLY fixture. 6-decimal ERC-20 with faucet + ERC-1363 `transferAndCall`.
 *
 * @dev    Never deployed to BSC Testnet or Mainnet. On BNB Smart Chain Testnet, Veyro uses
 *         Zama's registry-verified confidential token `cUSDCMock`
 *         (wrapper 0xbD875FBC6048461f703691793049Da082CeF9e78, underlying USD Coin (Mock)
 *         0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC). This mock only exists so local
 *         in-memory Foundry tests do not need an RPC fork.
 */
contract MockUSDC is ERC1363 {
    /// @notice Amount minted per faucet call (100,000 USDC).
    uint256 public constant FAUCET_AMOUNT = 100_000 * 1e6;

    /// @notice Minimum delay between faucet claims per address.
    uint256 public constant FAUCET_COOLDOWN = 5 minutes;

    /// @notice Timestamp of the last faucet claim for each address.
    mapping(address account => uint256 timestamp) public lastFaucetAt;

    event FaucetClaimed(address indexed account, uint256 amount);

    constructor() ERC20("USD Coin (Mock)", "USDC") ERC1363() {}

    /// @notice Standard USDC precision.
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mints test USDC to the caller, rate-limited per address.
    function faucet() external {
        uint256 lastClaim = lastFaucetAt[msg.sender];
        require(lastClaim == 0 || block.timestamp >= lastClaim + FAUCET_COOLDOWN, "MockUSDC: faucet cooldown");
        lastFaucetAt[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);
        emit FaucetClaimed(msg.sender, FAUCET_AMOUNT);
    }
}
