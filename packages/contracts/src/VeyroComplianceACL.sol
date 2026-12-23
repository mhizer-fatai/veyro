// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/**
 * @title  VeyroComplianceACL
 * @notice Shared registry of approved auditors ("Observers") per Veyro entity contract
 *         (VeyroPayrollVault, VeyroInvoicePay, ...).
 *
 * @dev    Only the entity contract itself (`msg.sender == entity`) may mutate its auditor set.
 *         Entity contracts expose an owner-gated `setAuditor(...)` that proxies here.
 *         Veyro entity contracts consult `isAuditor(entity, auditor)` before granting FHE ACL
 *         access to encrypted run totals, payslips, invoices and the statutory tax escrow.
 */
contract VeyroComplianceACL {
    mapping(address entity => mapping(address auditor => bool)) private _auditors;
    mapping(address entity => address[]) private _auditorLists;

    event AuditorUpdated(address indexed entity, address indexed auditor, bool approved, uint64 timestamp);

    error OnlyEntity(address caller, address entity);
    error ZeroAddress();

    /// @notice Approve or revoke `auditor` for `entity`. Callable only by the entity itself.
    function setAuditor(address entity, address auditor, bool approved) external {
        if (msg.sender != entity) revert OnlyEntity(msg.sender, entity);
        if (auditor == address(0)) revert ZeroAddress();

        if (approved && !_auditors[entity][auditor]) {
            _auditors[entity][auditor] = true;
            _auditorLists[entity].push(auditor);
        } else if (!approved && _auditors[entity][auditor]) {
            _auditors[entity][auditor] = false;
        }

        emit AuditorUpdated(entity, auditor, approved, uint64(block.timestamp));
    }

    /// @notice Returns true if `auditor` is currently an approved auditor for `entity`.
    function isAuditor(address entity, address auditor) external view returns (bool) {
        return _auditors[entity][auditor];
    }

    /// @notice Returns every address ever approved as auditor for `entity` (including revoked ones).
    /// @dev    Callers must still filter with `isAuditor(entity, addr)`.
    function getAuditors(address entity) external view returns (address[] memory) {
        return _auditorLists[entity];
    }

    /// @notice Returns the number of addresses ever approved for `entity`.
    function getAuditorCount(address entity) external view returns (uint256) {
        return _auditorLists[entity].length;
    }
}
