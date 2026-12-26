// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {VeyroPayrollVault} from "./VeyroPayrollVault.sol";
import {VeyroInvoicePay} from "./VeyroInvoicePay.sol";

/**
 * @title  VeyroVaults
 * @notice Issues every Veyro business its own pair of confidential vaults on BNB Smart Chain:
 *         one {VeyroPayrollVault} for salaries and one {VeyroInvoicePay} for supplier bills.
 *
 * @dev    A business wallet calls {createBusinessVaults} once and becomes the owner of both new
 *         contracts. Every vault shares the Zama-registry-verified ERC-7984 payment token fixed
 *         at deployment. The registry is public so the backend and web app can verify which
 *         vaults belong to which business.
 */
contract VeyroVaults {
    /// @notice Zama-registry-verified ERC-7984 confidential payment token used by every vault.
    IERC7984 public immutable paymentToken;

    /// @notice Payroll vault issued to each business wallet (zero until created).
    mapping(address business => address vault) public payrollVaultOf;

    /// @notice Invoice vault issued to each business wallet (zero until created).
    mapping(address business => address invoicePay) public invoicePayOf;

    event BusinessVaultsCreated(
        address indexed owner,
        address indexed payrollVault,
        address indexed invoicePay,
        uint64 timestamp
    );

    error ZeroToken();
    error VaultsAlreadyCreated(address owner);

    constructor(IERC7984 paymentToken_) {
        if (address(paymentToken_) == address(0)) revert ZeroToken();
        paymentToken = paymentToken_;
    }

    /// @notice Issues the caller's payroll vault and invoice vault, both owned by the caller.
    /// @return payrollVault Address of the new {VeyroPayrollVault}.
    /// @return invoicePay   Address of the new {VeyroInvoicePay}.
    function createBusinessVaults() external returns (address payrollVault, address invoicePay) {
        if (payrollVaultOf[msg.sender] != address(0)) revert VaultsAlreadyCreated(msg.sender);

        VeyroPayrollVault vault = new VeyroPayrollVault(paymentToken, msg.sender);
        VeyroInvoicePay pay = new VeyroInvoicePay(paymentToken, msg.sender);
        payrollVault = address(vault);
        invoicePay = address(pay);

        payrollVaultOf[msg.sender] = payrollVault;
        invoicePayOf[msg.sender] = invoicePay;

        emit BusinessVaultsCreated(msg.sender, payrollVault, invoicePay, uint64(block.timestamp));
    }

    /// @notice Returns both vault addresses issued to `business` (zero addresses when none).
    function getVaults(address business) external view returns (address payrollVault, address invoicePay) {
        return (payrollVaultOf[business], invoicePayOf[business]);
    }
}
