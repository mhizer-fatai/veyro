// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC1363} from "@openzeppelin/contracts/token/ERC20/extensions/ERC1363.sol";

/**
 * @title  MockUSDT
 * @notice Testnet BEP-20 stablecoin (6 decimals) with an ERC-1363 `transferAndCall`
 *         extension so users can shield into ERC-7984 cUSDT in a single transaction.
 * @dev    Testnet/demo only. Not intended for mainnet deployment.
 */
contract MockUSDT is ERC1363 {
    /// @notice Amount minted per faucet call (100,000 tUSDT).
    uint256 public constant FAUCET_AMOUNT = 100_000 * 1e6;

    /// @notice Minimum delay between faucet claims per address.
    uint256 public constant FAUCET_COOLDOWN = 5 minutes;

    /// @notice Timestamp of the last faucet claim for each address.
    mapping(address account => uint256 timestamp) public lastFaucetAt;

    event FaucetClaimed(address indexed account, uint256 amount);

    constructor() ERC20("Veyro Testnet USDT", "tUSDT") ERC1363() {}

    /// @notice Standard BEP-20/USDT precision.
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mints testnet tUSDT to the caller, rate-limited per address.
    function faucet() external {
        uint256 lastClaim = lastFaucetAt[msg.sender];
        require(lastClaim == 0 || block.timestamp >= lastClaim + FAUCET_COOLDOWN, "MockUSDT: faucet cooldown");
        lastFaucetAt[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);
        emit FaucetClaimed(msg.sender, FAUCET_AMOUNT);
    }
}
