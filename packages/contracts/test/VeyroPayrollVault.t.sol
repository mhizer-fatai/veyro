// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {TypedValue} from "@fhevm/forge/TypedValue.sol";
import {EncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockConfidentialWrapper} from "./mocks/MockConfidentialWrapper.sol";
import {VeyroPayrollVault} from "../src/VeyroPayrollVault.sol";

/**
 * @title VeyroPayrollVaultTest
 * @notice End-to-end verification of confidential payroll on the v2 contract:
 *         encrypted input -> homomorphic PAYE -> public 1-bit budget proof ->
 *         confidential batch settlement -> statutory tax escrow, with a single owner and emergency pause.
 */
contract VeyroPayrollVaultTest is TestFhevm {
    MockUSDC internal usdc;
    MockConfidentialWrapper internal cUSDC;
    VeyroPayrollVault internal vault;

    address internal employer = makeAddr("employer");
    address internal attacker = makeAddr("attacker");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    bytes32 internal constant RUN_ID = keccak256("veyro-payroll-dec-2026");


    function setUp() public override {
        super.setUp();

        usdc = new MockUSDC();
        cUSDC = new MockConfidentialWrapper(IERC20(address(usdc)), "Veyro Confidential USDC", "cUSDC", "https://veyro.xyz/cusdc");
        vault = new VeyroPayrollVault(IERC7984(address(cUSDC)), employer);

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

    function _createRun(
        bytes32 runId,
        string memory label,
        address[] memory employees,
        uint16[] memory bps,
        uint64[] memory grosses
    ) internal {
        (externalEuint64[] memory enc, bytes memory proof) = _encryptGrosses(grosses, employer);
        vm.prank(employer);
        vault.createPayrollRun(runId, label, employees, enc, bps, proof);
    }

    function _twoEmployeeArrays()
        internal
        view
        returns (address[] memory emps, uint16[] memory bps, uint64[] memory grosses)
    {
        emps = new address[](2);
        emps[0] = alice;
        emps[1] = bob;

        bps = new uint16[](2);
        bps[0] = 700; // 7% PAYE
        bps[1] = 700;

        grosses = new uint64[](2);
        grosses[0] = 5_000e6;
        grosses[1] = 3_000e6;
    }

    function _createDefaultRun() internal {
        (address[] memory emps, uint16[] memory bps, uint64[] memory grosses) = _twoEmployeeArrays();
        _createRun(RUN_ID, "December 2026 Payroll", emps, bps, grosses);
    }

    function _requestAndCertifyBudget(bytes32 runId) internal returns (bool passed) {
        vm.prank(employer);
        vault.requestBudgetCheck(runId);
        bytes memory proof;
        (passed, proof) = decryptPublicWithSignatures(vault.withinBudget(runId));
        vm.prank(employer);
        vault.certifyBudget(runId, passed, proof);
    }

    function _requestSolvency(bytes32 runId) internal returns (bool passed, bytes memory proof) {
        vm.prank(employer);
        vault.requestSolvencyCheck(runId);
        (passed, proof) = decryptPublicWithSignatures(vault.solvent(runId));
    }

    function _certifySolvency(bytes32 runId) internal returns (bool passed) {
        bytes memory proof;
        (passed, proof) = _requestSolvency(runId);
        vm.prank(employer);
        vault.certifySolvency(runId, passed, proof);
    }

    /// @dev Budget + solvency certification; returns the budget result.
    function _requestAndCertify(bytes32 runId) internal returns (bool passed) {
        passed = _requestAndCertifyBudget(runId);
        if (passed) _certifySolvency(runId);
    }

    function _singleRun(bytes32 runId, uint16 bps, uint64 gross) internal {
        address[] memory emps = new address[](1);
        emps[0] = alice;
        uint16[] memory rates = new uint16[](1);
        rates[0] = bps;
        uint64[] memory grosses = new uint64[](1);
        grosses[0] = gross;
        _createRun(runId, "Run", emps, rates, grosses);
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
        assertEq(decrypt(p0.gross, address(vault), "employer"), 5_000e6);
        assertEq(decrypt(p0.tax, address(vault), "employer"), 350e6);
        assertEq(decrypt(p0.net, address(vault), "employer"), 4_650e6);

        // Staged ACL: employees cannot decrypt a merely-created run.
        vm.expectRevert();
        this.decryptAs(p0.net, address(vault), "alice");

        VeyroPayrollVault.Payslip memory p1 = vault.getPayslip(RUN_ID, 1);
        assertEq(p1.employee, bob);
        assertEq(decrypt(p1.net, address(vault), "employer"), 2_790e6);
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
        vm.expectRevert(VeyroPayrollVault.BudgetCapNotSet.selector);
        vault.createPayrollRun(keccak256("no-budget"), "No Budget", emps, enc, bps, proof);
    }

    function test_createPayrollRun_rejectsDuplicateRunId() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        address[] memory emps = new address[](1);
        emps[0] = alice;
        uint16[] memory bps = new uint16[](1);
        uint64[] memory grosses = new uint64[](1);
        grosses[0] = 100e6;

        (externalEuint64[] memory enc, bytes memory proof) = _encryptGrosses(grosses, employer);

        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(VeyroPayrollVault.RunExists.selector, RUN_ID));
        vault.createPayrollRun(RUN_ID, "Duplicate", emps, enc, bps, proof);
    }

    function test_createPayrollRun_rejectsZeroEmployeesWithoutBudget() public {
        // BadBatchSize is checked before the budget cap, so no encryption is needed here.
        address[] memory none = new address[](0);
        externalEuint64[] memory noGross = new externalEuint64[](0);
        uint16[] memory noBps = new uint16[](0);

        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(VeyroPayrollVault.BadBatchSize.selector, 0));
        vault.createPayrollRun(keccak256("empty"), "Empty", none, noGross, noBps, "");
    }

    function test_createPayrollRun_validatesBatchAndInputs() public {
        _setBudget(10_000e6);

        // More than MAX_BATCH_SIZE (12) → rejected before any input is read.
        address[] memory tooMany = new address[](13);
        externalEuint64[] memory enc13 = new externalEuint64[](13);
        uint16[] memory bps13 = new uint16[](13);
        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(VeyroPayrollVault.BadBatchSize.selector, 13));
        vault.createPayrollRun(keccak256("too-many"), "Too many", tooMany, enc13, bps13, "");

        // Length mismatch.
        address[] memory oneEmp = new address[](1);
        oneEmp[0] = alice;
        uint16[] memory oneBps = new uint16[](1);
        externalEuint64[] memory zeroGross = new externalEuint64[](0);
        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.LengthMismatch.selector);
        vault.createPayrollRun(keccak256("mismatch"), "Mismatch", oneEmp, zeroGross, oneBps, "");

        // Zero employee.
        address[] memory zeroEmp = new address[](1);
        externalEuint64[] memory dummy = new externalEuint64[](1);
        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.ZeroEmployee.selector);
        vault.createPayrollRun(keccak256("zero-emp"), "Zero employee", zeroEmp, dummy, oneBps, "");

        // Tax rate above 100%.
        oneBps[0] = 10_001;
        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(VeyroPayrollVault.BpsTooHigh.selector, 10_001));
        vault.createPayrollRun(keccak256("bad-bps"), "Bad bps", oneEmp, dummy, oneBps, "");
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

    function test_onlyOwner_canCallEveryAdminFunction() public {
        bytes memory expected = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker);

        vm.startPrank(attacker);

        vm.expectRevert(expected);
        vault.setBudgetCap(externalEuint64.wrap(bytes32(0)), "");
        vm.expectRevert(expected);
        vault.createPayrollRun(RUN_ID, "Hijack", new address[](0), new externalEuint64[](0), new uint16[](0), "");
        vm.expectRevert(expected);
        vault.requestBudgetCheck(RUN_ID);
        vm.expectRevert(expected);
        vault.certifyBudget(RUN_ID, true, "");
        vm.expectRevert(expected);
        vault.requestSolvencyCheck(RUN_ID);
        vm.expectRevert(expected);
        vault.certifySolvency(RUN_ID, true, "");
        vm.expectRevert(expected);
        vault.executePayrollRun(RUN_ID);
        vm.expectRevert(expected);
        vault.remitTax(attacker);
        vm.expectRevert(expected);
        vault.cancelRun(RUN_ID);
        vm.expectRevert(expected);
        vault.pause();
        vm.expectRevert(expected);
        vault.unpause();

        vm.stopPrank();
    }

    // ---------------------------------------------------------------------
    // Public 1-bit budget proof + execution + tax escrow
    // ---------------------------------------------------------------------

    function test_budgetFlow_withinBudget_executesAndEscrowsTax() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        bool passed = _requestAndCertify(RUN_ID);
        assertTrue(passed);
        assertEq(uint8(vault.getRun(RUN_ID).status), uint8(VeyroPayrollVault.RunStatus.CERTIFIED));

        vm.prank(employer);
        vault.executePayrollRun(RUN_ID);
        assertEq(uint8(vault.getRun(RUN_ID).status), uint8(VeyroPayrollVault.RunStatus.EXECUTED));

        // Employees received encrypted net pay into their confidential cUSDC balances.
        // Execution grants each employee ACL to their own payslip.
        VeyroPayrollVault.Payslip memory paidSlip = vault.getPayslip(RUN_ID, 0);
        assertEq(decrypt(paidSlip.gross, address(vault), "alice"), 5_000e6);
        assertEq(decrypt(paidSlip.tax, address(vault), "alice"), 350e6);
        assertEq(decrypt(paidSlip.net, address(vault), "alice"), 4_650e6);

        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 4_650e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(bob), address(cUSDC), "bob"), 2_790e6);

        // Withheld statutory tax sits in the encrypted tax escrow ledger.
        assertEq(decrypt(vault.getTaxEscrow(), address(vault), "employer"), 560e6);
    }

    function test_budgetFlow_overBudget_cannotExecuteOrRecertify() public {
        _setBudget(5_000e6);
        _createDefaultRun();

        bool passed = _requestAndCertify(RUN_ID);
        assertFalse(passed);

        VeyroPayrollVault.PayrollRun memory run = vault.getRun(RUN_ID);
        assertEq(uint8(run.status), uint8(VeyroPayrollVault.RunStatus.CREATED));
        assertTrue(run.budgetCertified);
        assertFalse(run.budgetPassed);

        // A failed 1-bit proof is final for that run: it cannot be certified again and never executes.
        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.AlreadyCertified.selector);
        vault.certifyBudget(RUN_ID, true, "");

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.BadStatus.selector);
        vault.executePayrollRun(RUN_ID);
    }

    function test_certify_revertsBeforeRequest() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.NotRequested.selector);
        vault.certifyBudget(RUN_ID, true, "");

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.BadStatus.selector);
        vault.certifyBudget(keccak256("unknown"), true, "");
    }

    function test_requestBudgetCheck_cannotBeRequestedTwice() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        vm.prank(employer);
        vault.requestBudgetCheck(RUN_ID);

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.AlreadyRequested.selector);
        vault.requestBudgetCheck(RUN_ID);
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
        vm.expectRevert(VeyroPayrollVault.BadStatus.selector);
        vault.executePayrollRun(RUN_ID);
    }

    function test_cancelRun_fromCreatedAndCertified_blocksExecution() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        vm.prank(employer);
        vault.cancelRun(RUN_ID);
        assertEq(uint8(vault.getRun(RUN_ID).status), uint8(VeyroPayrollVault.RunStatus.CANCELLED));

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.BadStatus.selector);
        vault.cancelRun(RUN_ID);

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.BadStatus.selector);
        vault.executePayrollRun(RUN_ID);

        // A CERTIFIED run can still be cancelled, after which it can never execute.
        address[] memory emps = new address[](1);
        emps[0] = alice;
        uint16[] memory bps = new uint16[](1);
        bps[0] = 500;
        uint64[] memory grosses = new uint64[](1);
        grosses[0] = 1_000e6;
        bytes32 run2 = keccak256("run-2");
        _createRun(run2, "Second run", emps, bps, grosses);

        assertTrue(_requestAndCertify(run2));
        vm.prank(employer);
        vault.cancelRun(run2);
        assertEq(uint8(vault.getRun(run2).status), uint8(VeyroPayrollVault.RunStatus.CANCELLED));

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.BadStatus.selector);
        vault.executePayrollRun(run2);
    }

    function test_executedRun_isTerminal() public {
        _setBudget(10_000e6);
        _createDefaultRun();
        _requestAndCertify(RUN_ID);
        vm.prank(employer);
        vault.executePayrollRun(RUN_ID);

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.BadStatus.selector);
        vault.executePayrollRun(RUN_ID);

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.BadStatus.selector);
        vault.cancelRun(RUN_ID);
    }

    // ---------------------------------------------------------------------
    // Invariants across several runs
    // ---------------------------------------------------------------------

    function test_invariants_totalsMatchPayslipsAndEscrowIsSumOfExecutedTax() public {
        _setBudget(100_000e6);

        // Run 1: two employees @ 7% — executed.
        _createDefaultRun();
        assertTrue(_requestAndCertify(RUN_ID));

        // Run 2: one employee @ 0% — cancelled.
        address[] memory one = new address[](1);
        one[0] = alice;
        uint16[] memory zeroBps = new uint16[](1);
        uint64[] memory g2 = new uint64[](1);
        g2[0] = 4_000e6;
        bytes32 run2 = keccak256("feb");
        _createRun(run2, "February", one, zeroBps, g2);

        // Run 3: one employee @ 100% — executed (all withheld, net 0).
        address[] memory oneBob = new address[](1);
        oneBob[0] = bob;
        uint16[] memory fullBps = new uint16[](1);
        fullBps[0] = 10_000;
        uint64[] memory g3 = new uint64[](1);
        g3[0] = 2_000e6;
        bytes32 run3 = keccak256("mar");
        _createRun(run3, "March", oneBob, fullBps, g3);
        assertTrue(_requestAndCertify(run3));

        // Execute runs 1 and 3; cancel run 2.
        vm.startPrank(employer);
        vault.executePayrollRun(RUN_ID);
        vault.executePayrollRun(run3);
        vault.cancelRun(run2);
        vm.stopPrank();

        // Totals equal the sum of their payslips.
        VeyroPayrollVault.PayrollRun memory r1 = vault.getRun(RUN_ID);
        VeyroPayrollVault.Payslip[] memory slips1 = vault.getPayslips(RUN_ID);
        uint64 sumGross;
        uint64 sumTax;
        uint64 sumNet;
        for (uint256 i; i < slips1.length; ++i) {
            sumGross += decrypt(slips1[i].gross, address(vault), "employer");
            sumTax += decrypt(slips1[i].tax, address(vault), "employer");
            sumNet += decrypt(slips1[i].net, address(vault), "employer");
        }
        assertEq(decrypt(r1.totalGross, address(vault), "employer"), sumGross);
        assertEq(decrypt(r1.totalTax, address(vault), "employer"), sumTax);
        assertEq(decrypt(r1.totalNet, address(vault), "employer"), sumNet);

        // Escrow equals the tax withheld by executed runs only (560 + 2,000 = 2,560).
        assertEq(decrypt(vault.getTaxEscrow(), address(vault), "employer"), 560e6 + 2_000e6);

        // Net pay landed in employee wallets; the cancelled run paid nobody.
        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 4_650e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(bob), address(cUSDC), "bob"), 2_790e6);
        assertEq(uint8(vault.getRun(run2).status), uint8(VeyroPayrollVault.RunStatus.CANCELLED));
    }

    function testFuzz_taxMath_matchesFloor(uint64 gross, uint16 bps) public {
        // Full euint64 range: tax math must not overflow before division.
        bps = uint16(bound(bps, 0, 10_000));

        _setBudget(type(uint64).max);

        address[] memory emps = new address[](1);
        emps[0] = alice;
        uint16[] memory rates = new uint16[](1);
        rates[0] = bps;
        uint64[] memory grosses = new uint64[](1);
        grosses[0] = gross;
        bytes32 runId = keccak256("fuzz-run");
        _createRun(runId, "Fuzz", emps, rates, grosses);

        uint64 expectedTax = uint64((uint256(gross) * bps) / 10_000);
        uint64 expectedNet = gross - expectedTax;

        VeyroPayrollVault.Payslip memory p = vault.getPayslip(runId, 0);
        assertEq(decrypt(p.gross, address(vault), "employer"), gross);
        assertEq(decrypt(p.tax, address(vault), "employer"), expectedTax);
        assertEq(decrypt(p.net, address(vault), "employer"), expectedNet);

        VeyroPayrollVault.PayrollRun memory run = vault.getRun(runId);
        assertEq(decrypt(run.totalGross, address(vault), "employer"), gross);
        assertEq(decrypt(run.totalTax, address(vault), "employer"), expectedTax);
        assertEq(decrypt(run.totalNet, address(vault), "employer"), expectedNet);
    }

    // ---------------------------------------------------------------------
    // Emergency pause + funding hook
    // ---------------------------------------------------------------------

    function test_pause_blocksNewRunsAndPayouts_butNotCancellation() public {
        _setBudget(10_000e6);
        _createDefaultRun();

        vm.prank(employer);
        vault.pause();
        assertTrue(vault.paused());

        // New runs are blocked while paused (modifier runs before the body).
        vm.prank(employer);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.createPayrollRun(keccak256("paused"), "Paused", new address[](0), new externalEuint64[](0), new uint16[](0), "");

        // Budget request and certification stay open; payout is blocked.
        vm.prank(employer);
        vault.requestBudgetCheck(RUN_ID);
        (bool passed, bytes memory proof) = decryptPublicWithSignatures(vault.withinBudget(RUN_ID));
        vm.prank(employer);
        vault.certifyBudget(RUN_ID, passed, proof);
        vm.prank(employer);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.executePayrollRun(RUN_ID);

        // Cancelling a certified run is allowed while paused.
        vm.prank(employer);
        vault.cancelRun(RUN_ID);
        assertEq(uint8(vault.getRun(RUN_ID).status), uint8(VeyroPayrollVault.RunStatus.CANCELLED));

        // Unpause and run a fresh payroll end-to-end.
        vm.startPrank(employer);
        vault.unpause();
        vm.stopPrank();
        assertFalse(vault.paused());

        address[] memory emps = new address[](1);
        emps[0] = alice;
        uint16[] memory bps = new uint16[](1);
        bps[0] = 500;
        uint64[] memory grosses = new uint64[](1);
        grosses[0] = 1_000e6;
        bytes32 run2 = keccak256("after-unpause");
        _createRun(run2, "After unpause", emps, bps, grosses);
        assertTrue(_requestAndCertify(run2));
        vm.prank(employer);
        vault.executePayrollRun(run2);
        assertEq(uint8(vault.getRun(run2).status), uint8(VeyroPayrollVault.RunStatus.EXECUTED));
    }

    function test_unpause_revertsWhenNotPaused() public {
        vm.prank(employer);
        vm.expectRevert(Pausable.ExpectedPause.selector);
        vault.unpause();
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

    function test_onConfidentialTransferReceived_rejectsNonTokenCaller() public {
        vm.prank(attacker);
        vm.expectRevert(VeyroPayrollVault.NotPaymentToken.selector);
        vault.onConfidentialTransferReceived(address(0), attacker, euint64.wrap(bytes32(0)), "");
    }

    function test_createPayrollRun_rejectsZeroRunIdAndDuplicateEmployee() public {
        _setBudget(10_000e6);
        address[] memory emps = new address[](2);
        emps[0] = alice;
        emps[1] = alice;
        uint16[] memory bps = new uint16[](2);
        externalEuint64[] memory dummy = new externalEuint64[](2);

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.ZeroRunId.selector);
        vault.createPayrollRun(bytes32(0), "Zero", emps, dummy, bps, "");

        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(VeyroPayrollVault.DuplicateEmployee.selector, alice));
        vault.createPayrollRun(keccak256("duplicate-employee"), "Duplicate", emps, dummy, bps, "");
    }

    function test_remitTax_transfersEscrowAndClearsLedger() public {
        _setBudget(10_000e6);
        _createDefaultRun();
        assertTrue(_requestAndCertify(RUN_ID));
        vm.prank(employer);
        vault.executePayrollRun(RUN_ID);
        assertEq(decrypt(vault.getTaxEscrow(), address(vault), "employer"), 560e6);

        address taxAuthority = makeAddr("taxAuthority");
        vm.prank(employer);
        vault.remitTax(taxAuthority);

        assertEq(decrypt(cUSDC.confidentialBalanceOf(taxAuthority), address(cUSDC), "taxAuthority"), 560e6);
        assertEq(decrypt(vault.getTaxEscrow(), address(vault), "employer"), 0);
    }

    function test_solvency_underfundedRunCannotExecute_thenFundingAllowsRetry() public {
        _setBudget(200_000e6);
        _singleRun(RUN_ID, 0, 100_001e6); // vault holds 100,000
        assertTrue(_requestAndCertifyBudget(RUN_ID));

        // No certificate yet: execution is blocked, not silently zero-paid.
        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.SolvencyNotPassed.selector);
        vault.executePayrollRun(RUN_ID);

        assertFalse(_certifySolvency(RUN_ID));
        assertEq(uint8(vault.getRun(RUN_ID).status), uint8(VeyroPayrollVault.RunStatus.CERTIFIED));
        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.SolvencyNotPassed.selector);
        vault.executePayrollRun(RUN_ID);
        assertFalse(vault.getRun(RUN_ID).reservationActive);

        // Fund the shortfall and re-request: a false certificate is not terminal.
        vm.warp(block.timestamp + 6 minutes);
        vm.startPrank(employer);
        usdc.faucet();
        cUSDC.wrap(address(vault), 1_000e6);
        vm.stopPrank();
        assertTrue(_certifySolvency(RUN_ID));

        vm.prank(employer);
        vault.executePayrollRun(RUN_ID);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 100_001e6);
        assertEq(decrypt(vault.getReservedGross(), address(vault), "employer"), 0);
    }

    function test_solvency_concurrentRunsCannotDoubleSpend_andCancelReleases() public {
        _setBudget(100_000e6);
        bytes32 runB = keccak256("run-b");
        _singleRun(RUN_ID, 0, 60_000e6);
        _singleRun(runB, 0, 60_000e6);
        assertTrue(_requestAndCertifyBudget(RUN_ID));
        assertTrue(_requestAndCertifyBudget(runB));

        // Both pending checks see the same unreserved balance and pass...
        (bool passedA, bytes memory proofA) = _requestSolvency(RUN_ID);
        (bool passedB, bytes memory proofB) = _requestSolvency(runB);
        assertTrue(passedA);
        assertTrue(passedB);

        // ...but only the first certification reserves; the second is stale.
        vm.prank(employer);
        vault.certifySolvency(RUN_ID, passedA, proofA);
        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.StaleSolvencyCertificate.selector);
        vault.certifySolvency(runB, passedB, proofB);

        // Recomputed against the reservation, run B is now insolvent.
        assertFalse(_certifySolvency(runB));
        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.SolvencyNotPassed.selector);
        vault.executePayrollRun(runB);

        // Cancelling run A releases its reservation, so run B can certify and pay.
        vm.prank(employer);
        vault.cancelRun(RUN_ID);
        assertEq(decrypt(vault.getReservedGross(), address(vault), "employer"), 0);
        assertTrue(_certifySolvency(runB));
        vm.prank(employer);
        vault.executePayrollRun(runB);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 60_000e6);
    }

    function test_solvency_certificateCannotReplay() public {
        _setBudget(10_000e6);
        _createDefaultRun();
        assertTrue(_requestAndCertifyBudget(RUN_ID));
        (bool passed, bytes memory proof) = _requestSolvency(RUN_ID);
        assertTrue(passed);
        vm.prank(employer);
        vault.certifySolvency(RUN_ID, passed, proof);

        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.AlreadyCertified.selector);
        vault.certifySolvency(RUN_ID, passed, proof);
        vm.prank(employer);
        vm.expectRevert(VeyroPayrollVault.SolvencyAlreadyReserved.selector);
        vault.requestSolvencyCheck(RUN_ID);
    }

    function test_solvency_taxEscrowCountsAgainstAvailableBalance() public {
        _setBudget(200_000e6);
        // Gross 90,000, tax 9,000, net 81,000: balance 19,000, escrow 9,000, available 10,000.
        _singleRun(RUN_ID, 1000, 90_000e6);
        assertTrue(_requestAndCertify(RUN_ID));
        vm.prank(employer);
        vault.executePayrollRun(RUN_ID);

        bytes32 tooBig = keccak256("too-big");
        _singleRun(tooBig, 0, 15_000e6); // fits balance 19,000 but not available 10,000
        assertTrue(_requestAndCertifyBudget(tooBig));
        assertFalse(_certifySolvency(tooBig));

        bytes32 fits = keccak256("fits");
        _singleRun(fits, 0, 10_000e6);
        assertTrue(_requestAndCertifyBudget(fits));
        assertTrue(_certifySolvency(fits));
    }

    /// @dev External self-call wrapper so `vm.expectRevert` can catch SDK decryption reverts.
    function decryptAs(euint64 handle, address contractAddress, string memory walletLabel) external returns (uint64) {
        return decrypt(handle, contractAddress, walletLabel);
    }
}
