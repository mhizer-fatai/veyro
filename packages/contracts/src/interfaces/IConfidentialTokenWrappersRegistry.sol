// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/**
 * @title  IConfidentialTokenWrappersRegistry
 * @notice Minimal interface of Zama's on-chain Confidential Token Wrappers Registry
 *         (source of truth for which ERC-7984 wrapper is the verified confidential version
 *         of a given ERC-20 token).
 *
 * @dev    BNB Smart Chain Testnet registry:
 *         0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43
 */
interface IConfidentialTokenWrappersRegistry {
    /// @notice Returns the verified confidential wrapper for `erc20TokenAddress`.
    /// @return isValid           True only when the pair is registered and not revoked.
    /// @return confidentialToken The wrapper address (or address(0) if never registered).
    function getConfidentialTokenAddress(address erc20TokenAddress)
        external
        view
        returns (bool isValid, address confidentialToken);

    /// @notice Returns the underlying ERC-20 token for a confidential wrapper.
    function getTokenAddress(address confidentialWrapperAddress)
        external
        view
        returns (bool isValid, address token);

    /// @notice Returns true if `confidentialWrapperAddress` is a valid (non-revoked) wrapper.
    function isConfidentialTokenValid(address confidentialWrapperAddress) external view returns (bool isValid);
}
