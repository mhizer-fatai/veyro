// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {VeyroPayrollVault} from "./VeyroPayrollVault.sol";
import {VeyroInvoicePay} from "./VeyroInvoicePay.sol";

/**
 * @title  VeyroFactory
 * @notice Deploys one confidential payroll vault and one accounts-payable vault per Veyro business.
 *         Both contracts are owned by the business wallet that calls {createBusinessVaults}.
 *
 * @dev    Every vault of this factory shares the same Zama-registry-verified ERC-7984 payment token,
 *         fixed at factory deployment. The registry is public so backend indexers and the web app can
 *         verify which vaults belong to which business.
 */
contract VeyroFactory {
    /// @notice Zama-registry-verified ERC-7984 confidential payment token used by every vault.
    IERC7984 public immutable paymentToken;

    /// @notice Payroll vault deployed for each business wallet (zero until created).
    mapping(address business => address vault) public payrollVaultOf;

    /// @notice Invoice vault deployed for each business wallet (zero until created).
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

    /// @notice Deploys the caller's payroll vault and invoice vault, both owned by the caller.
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

    /// @notice Returns both vault addresses deployed for `business` (zero addresses when none).
    function getVaults(address business) external view returns (address payrollVault, address invoicePay) {
        return (payrollVaultOf[business], invoicePayOf[business]);
    }
}
