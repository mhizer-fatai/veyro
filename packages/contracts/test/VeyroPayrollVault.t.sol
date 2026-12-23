// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {TypedValue} from "@fhevm/forge/TypedValue.sol";
import {EncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockConfidentialWrapper} from "./mocks/MockConfidentialWrapper.sol";
import {VeyroComplianceACL} from "../src/VeyroComplianceACL.sol";
import {VeyroPayrollVault} from "../src/VeyroPayrollVault.sol";

/**
 * @title VeyroPayrollVaultTest
 * @notice End-to-end verification of confidential payroll:
 *         encrypted input -> homomorphic PAYE/WHT -> public 1-bit budget proof ->
 *         confidential batch settlement -> statutory tax escrow -> auditor & selective disclosure.
 */
contract VeyroPayrollVaultTest is TestFhevm {
    MockUSDC internal usdc;
    MockConfidentialWrapper internal cUSDC;
    VeyroComplianceACL internal acl;
    VeyroPayrollVault internal vault;

    address internal employer = makeAddr("employer");
    address internal hr = makeAddr("hr");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal auditor = makeAddr("auditor");
    address internal landlord = makeAddr("landlord");

    bytes32 internal constant RUN_ID = keccak256("veyro-payroll-dec-2026");

    function setUp() public override {
        super.setUp();

        usdc = new MockUSDC();
        cUSDC = new MockConfidentialWrapper(IERC20(address(usdc)), "Veyro Confidential USDC", "cUSDC", "https://veyro.xyz/cusdc");
        acl = new VeyroComplianceACL();
        vault = new VeyroPayrollVault(IERC7984(address(cUSDC)), acl, employer);

        // Fund the vault with 100,000 cUSDC (shielded from public USDC).
        vm.startPrank(employer);
        usdc.faucet();
        usdc.approve(address(cUSDC), type(uint256).max);
        cUSDC.wrap(address(vault), 100_000e6);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    function _encryptGrosses(uint64[] memory amounts, address user)
        internal
        returns (externalEuint64[] memory enc, bytes memory proof)
    {
        TypedValue[] memory vals = new TypedValue[](amounts.length);
        for (uint256 i; i < amounts.length; ++i) {
            vals[i] = tvUint64(amounts[i]);
        }
        EncryptedInput memory input = encryptValues(vals, address(vault), user);
        enc = new externalEuint64[](amounts.length);
        for (uint256 i; i < amounts.length; ++i) {
            enc[i] = input.externalEuint64At(i);
        }
        proof = input.inputProof();
    }

    function _setBudget(uint64 cap) internal {
        (externalEuint64 encCap, bytes memory proof) = encryptUint64(cap, address(vault), employer);
        vm.prank(employer);
        vault.setBudgetCap(encCap, proof);
    }

    function _createDefaultRun() internal {
        address[] memory emps = new address[](2);
        emps[0] = alice;
        emps[1] = bob;

        uint16[] memory bps = new uint16[](2);
        bps[0] = 700; // 7% PAYE
        bps[1] = 700; // 7% PAYE

        uint64[] memory grosses = new uint64[](2);
        grosses[0] = 5_000e6;
        grosses[1] = 3_000e6;

        (externalEuint64[] memory enc, bytes memory proof) = _encryptGrosses(grosses, employer);

        vm.prank(employer);
        vault.createPayrollRun(RUN_ID, "December 2026 Payroll", emps, enc, bps, proof);
    }

    function _certifyAndExecuteDefaultRun() internal returns (bytes32 runId) {
        runId = RUN_ID;
        vm.prank(employer);
        vault.requestBudgetCheck(runId);
        (bool passed, bytes memory proof) = decryptPublicWithSignatures(vault.withinBudget(runId));
        vm.prank(employer);
        vault.certifyBudget(runId, passed, proof);
        vm.prank(employer);
        vault.executePayrollRun(runId);
    }

    // ---------------------------------------------------------------------
    // Creation, homomorphic tax, ACL isolation
    // ---------------------------------------------------------------------

    function test_createPayrollRun_computesTaxHomomorphically() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        VeyroPayrollVault.PayrollRun memory run = vault.getRun(RUN_ID);
        assertEq(uint8(run.status), uint8(VeyroPayrollVault.RunStatus.CREATED));
        assertEq(run.payslipCount, 2);
        assertEq(run.creator, employer);

        assertEq(decrypt(run.totalGross, address(vault), "employer"), 8_000e6);
        assertEq(decrypt(run.totalTax, address(vault), "employer"), 560e6);
        assertEq(decrypt(run.totalNet, address(vault), "employer"), 7_440e6);

        VeyroPayrollVault.Payslip memory p0 = vault.getPayslip(RUN_ID, 0);
        assertEq(p0.employee, alice);
        assertEq(p0.taxBps, 700);
        assertEq(decrypt(p0.gross, address(vault), "alice"), 5_000e6);
        assertEq(decrypt(p0.tax, address(vault), "alice"), 350e6);
        assertEq(decrypt(p0.net, address(vault), "alice"), 4_650e6);

        VeyroPayrollVault.Payslip memory p1 = vault.getPayslip(RUN_ID, 1);
        assertEq(p1.employee, bob);
        assertEq(decrypt(p1.net, address(vault), "bob"), 2_790e6);
    }

    function test_createPayrollRun_revertsWithoutBudgetCap() public {
        address[] memory emps = new address[](1);
        emps[0] = alice;
        uint16[] memory bps = new uint16[](1);
        bps[0] = 500;
        uint64[] memory grosses = new uint64[](1);
        grosses[0] = 1_000e6;

        (externalEuint64[] memory enc, bytes memory proof) = _encryptGrosses(grosses, employer);

        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: budget cap not set"));
        vault.createPayrollRun(keccak256("no-budget"), "No Budget", emps, enc, bps, proof);
    }

    function test_createPayrollRun_rejectsDuplicateRunId() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        address[] memory emps = new address[](1);
        emps[0] = alice;
        uint16[] memory bps = new uint16[](1);
        bps[0] = 0;
        uint64[] memory grosses = new uint64[](1);
        grosses[0] = 100e6;

        (externalEuint64[] memory enc, bytes memory proof) = _encryptGrosses(grosses, employer);

        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: run exists"));
        vault.createPayrollRun(RUN_ID, "Duplicate", emps, enc, bps, proof);
    }

    function test_aclIsolation_employeeCannotDecryptOthersOrTotals() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        VeyroPayrollVault.PayrollRun memory run = vault.getRun(RUN_ID);
        VeyroPayrollVault.Payslip memory p0 = vault.getPayslip(RUN_ID, 0);

        // Bob cannot decrypt Alice's payslip.
        vm.expectRevert();
        this.decryptAs(p0.net, address(vault), "bob");

        // Alice cannot decrypt the company-wide payroll totals.
        vm.expectRevert();
        this.decryptAs(run.totalGross, address(vault), "alice");
    }

    // ---------------------------------------------------------------------
    // Public 1-bit budget proof + execution + tax escrow
    // ---------------------------------------------------------------------

    function test_budgetFlow_withinBudget_executesAndEscrowsTax() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        vm.prank(employer);
        vault.requestBudgetCheck(RUN_ID);

        (bool passed, bytes memory proof) = decryptPublicWithSignatures(vault.withinBudget(RUN_ID));
        assertTrue(passed);

        vm.prank(employer);
        vault.certifyBudget(RUN_ID, passed, proof);
        assertEq(uint8(vault.getRun(RUN_ID).status), uint8(VeyroPayrollVault.RunStatus.CERTIFIED));

        vm.prank(employer);
        vault.executePayrollRun(RUN_ID);
        assertEq(uint8(vault.getRun(RUN_ID).status), uint8(VeyroPayrollVault.RunStatus.EXECUTED));

        // Employees received encrypted net pay into their confidential cUSDC balances.
        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 4_650e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(bob), address(cUSDC), "bob"), 2_790e6);

        // Withheld statutory tax sits in the encrypted tax escrow ledger.
        assertEq(decrypt(vault.getTaxEscrow(), address(vault), "employer"), 560e6);
    }

    function test_budgetFlow_overBudget_cannotExecute() public {
        _setBudget(5_000e6);
        _createDefaultRun();

        vm.prank(employer);
        vault.requestBudgetCheck(RUN_ID);

        (bool passed, bytes memory proof) = decryptPublicWithSignatures(vault.withinBudget(RUN_ID));
        assertFalse(passed);

        vm.prank(employer);
        vault.certifyBudget(RUN_ID, false, proof);
        assertEq(uint8(vault.getRun(RUN_ID).status), uint8(VeyroPayrollVault.RunStatus.CREATED));

        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: not certified"));
        vault.executePayrollRun(RUN_ID);
    }

    function test_forgedBudgetCertification_reverts() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        vm.prank(employer);
        vault.requestBudgetCheck(RUN_ID);

        (bool passed, bytes memory proof) = decryptPublicWithSignatures(vault.withinBudget(RUN_ID));
        assertTrue(passed);

        vm.prank(employer);
        vm.expectRevert();
        vault.certifyBudget(RUN_ID, !passed, proof);
    }

    function test_executeBeforeCertification_reverts() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: not certified"));
        vault.executePayrollRun(RUN_ID);
    }

    function test_cancelRun_blocksExecution() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        vm.prank(employer);
        vault.cancelRun(RUN_ID);
        assertEq(uint8(vault.getRun(RUN_ID).status), uint8(VeyroPayrollVault.RunStatus.CANCELLED));

        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: cannot cancel"));
        vault.cancelRun(RUN_ID);
    }

    // ---------------------------------------------------------------------
    // Auditor ("Observer") access
    // ---------------------------------------------------------------------

    function test_auditorAccess_requiresApprovalAndDecryptsRunAndEscrow() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        // Unapproved auditor cannot be granted access.
        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: not approved auditor"));
        vault.grantAuditorAccess(RUN_ID, landlord);

        // Approve auditor via compliance registry and grant access.
        vm.prank(employer);
        vault.setAuditor(auditor, true);
        assertTrue(acl.isAuditor(address(vault), auditor));

        vm.prank(employer);
        vault.grantAuditorAccess(RUN_ID, auditor);

        VeyroPayrollVault.PayrollRun memory run = vault.getRun(RUN_ID);
        assertEq(decrypt(run.totalTax, address(vault), "auditor"), 560e6);
        assertEq(decrypt(vault.getPayslip(RUN_ID, 1).net, address(vault), "auditor"), 2_790e6);
        assertEq(decrypt(vault.getTaxEscrow(), address(vault), "auditor"), 0);

        // Execute: escrow handle rotates but stays decryptable by the approved auditor.
        vm.prank(employer);
        vault.requestBudgetCheck(RUN_ID);
        (bool passed, bytes memory proof) = decryptPublicWithSignatures(vault.withinBudget(RUN_ID));
        vm.prank(employer);
        vault.certifyBudget(RUN_ID, passed, proof);
        vm.prank(employer);
        vault.executePayrollRun(RUN_ID);

        assertEq(decrypt(vault.getTaxEscrow(), address(vault), "auditor"), 560e6);
    }

    // ---------------------------------------------------------------------
    // Employee selective disclosure (time-boxed proof of income)
    // ---------------------------------------------------------------------

    function test_selectiveDisclosure_timeBoxedAndRevocable() public {
        _setBudget(10_000e6);
        _createDefaultRun();
        _certifyAndExecuteDefaultRun();

        uint64 expiresAt = uint64(block.timestamp + 30 days);

        // Only Alice can grant disclosure for her own payslip.
        vm.prank(bob);
        vm.expectRevert(bytes("Veyro: not employee"));
        vault.grantPayslipDisclosure(RUN_ID, 0, landlord, expiresAt);

        vm.prank(alice);
        bytes32 grantId = vault.grantPayslipDisclosure(RUN_ID, 0, landlord, expiresAt);

        assertTrue(vault.isDisclosureValid(grantId));

        VeyroPayrollVault.Payslip memory p0 = vault.getPayslip(RUN_ID, 0);
        assertEq(decrypt(p0.gross, address(vault), "landlord"), 5_000e6);
        assertEq(decrypt(p0.tax, address(vault), "landlord"), 350e6);
        assertEq(decrypt(p0.net, address(vault), "landlord"), 4_650e6);

        // Landlord is NOT granted access to Bob's payslip.
        VeyroPayrollVault.Payslip memory p1 = vault.getPayslip(RUN_ID, 1);
        vm.expectRevert();
        this.decryptAs(p1.net, address(vault), "landlord");

        // Grant expires.
        vm.warp(expiresAt + 1);
        assertFalse(vault.isDisclosureValid(grantId));
    }

    function test_selectiveDisclosure_revoke() public {
        _setBudget(10_000e6);
        _createDefaultRun();
        _certifyAndExecuteDefaultRun();

        uint64 expiresAt = uint64(block.timestamp + 7 days);
        vm.prank(alice);
        bytes32 grantId = vault.grantPayslipDisclosure(RUN_ID, 0, landlord, expiresAt);

        // Non-grantor cannot revoke.
        vm.prank(bob);
        vm.expectRevert(bytes("Veyro: not grantor"));
        vault.revokeDisclosure(grantId);

        vm.prank(alice);
        vault.revokeDisclosure(grantId);
        assertFalse(vault.isDisclosureValid(grantId));
    }

    // ---------------------------------------------------------------------
    // Maker / Checker separation
    // ---------------------------------------------------------------------

    function test_makerChecker_operatorCanDraftButNotCertifyOrExecute() public {
        _setBudget(10_000e6);

        vm.prank(employer);
        vault.setOperator(hr, true);
        assertTrue(vault.isOperator(hr));

        address[] memory emps = new address[](1);
        emps[0] = alice;
        uint16[] memory bps = new uint16[](1);
        bps[0] = 500;
        uint64[] memory grosses = new uint64[](1);
        grosses[0] = 1_000e6;

        (externalEuint64[] memory enc, bytes memory proof) = _encryptGrosses(grosses, hr);

        bytes32 hrRun = keccak256("hr-run");
        vm.prank(hr);
        vault.createPayrollRun(hrRun, "HR Draft", emps, enc, bps, proof);
        assertEq(vault.getRun(hrRun).creator, hr);

        // HR cannot request/certify budget checks or execute payouts.
        vm.prank(hr);
        vm.expectRevert();
        vault.requestBudgetCheck(hrRun);

        vm.prank(hr);
        vm.expectRevert();
        vault.executePayrollRun(hrRun);
    }

    function test_vaultAcceptsConfidentialTransferAndCallDeposit() public {
        // Claim a second faucet drop after cooldown, shield it and push it to the vault via callback.
        vm.warp(block.timestamp + 6 minutes);
        vm.startPrank(employer);
        usdc.faucet();
        cUSDC.wrap(employer, 1_000e6);
        (externalEuint64 encAmount, bytes memory proof) = encryptUint64(1_000e6, address(cUSDC), employer);
        cUSDC.confidentialTransferAndCall(address(vault), encAmount, proof, "");
        vm.stopPrank();
    }

    /// @dev External self-call wrapper so `vm.expectRevert` can catch SDK decryption reverts.
    function decryptAs(euint64 handle, address contractAddress, string memory walletLabel) external returns (uint64) {
        return decrypt(handle, contractAddress, walletLabel);
    }
}
