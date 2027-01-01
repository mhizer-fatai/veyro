// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockConfidentialWrapper} from "./mocks/MockConfidentialWrapper.sol";
import {VeyroInvoicePay} from "../src/VeyroInvoicePay.sol";

/**
 * @title VeyroInvoicePayTest
 * @notice End-to-end verification of confidential B2B invoice-to-pay (v2 contract):
 *         encrypted invoice -> homomorphic WHT split -> confidential settlement ->
 *         WHT tax escrow, with a single owner and emergency pause.
 */
contract VeyroInvoicePayTest is TestFhevm {
    MockUSDC internal usdc;
    MockConfidentialWrapper internal cUSDC;
    VeyroInvoicePay internal ap;

    address internal employer = makeAddr("employer");
    address internal attacker = makeAddr("attacker");
    address internal vendorA = makeAddr("vendorA");
    address internal vendorB = makeAddr("vendorB");

    bytes32 internal constant INV_A = keccak256("INV-2026-001");
    bytes32 internal constant INV_B = keccak256("INV-2026-002");
    bytes32 internal constant INV_C = keccak256("INV-2026-003");


    function setUp() public override {
        super.setUp();

        usdc = new MockUSDC();
        cUSDC = new MockConfidentialWrapper(IERC20(address(usdc)), "Veyro Confidential USDC", "cUSDC", "https://veyro.xyz/cusdc");
        ap = new VeyroInvoicePay(IERC7984(address(cUSDC)), employer);

        // Fund the AP vault with 50,000 cUSDC.
        vm.startPrank(employer);
        usdc.faucet();
        usdc.approve(address(cUSDC), type(uint256).max);
        cUSDC.wrap(address(ap), 50_000e6);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    function _createInvoice(bytes32 invoiceId, address vendor, uint16 whtBps, uint64 amount) internal {
        (externalEuint64 encAmount, bytes memory proof) = encryptUint64(amount, address(ap), employer);
        vm.prank(employer);
        ap.createInvoice(invoiceId, keccak256(abi.encode(invoiceId)), vendor, whtBps, encAmount, proof);
    }

    function _requestSolvency(bytes32 invoiceId) internal returns (bool passed, bytes memory proof) {
        vm.prank(employer);
        ap.requestSolvencyCheck(invoiceId);
        (passed, proof) = decryptPublicWithSignatures(ap.solvent(invoiceId));
    }

    function _certifySolvency(bytes32 invoiceId) internal returns (bool passed) {
        bytes memory proof;
        (passed, proof) = _requestSolvency(invoiceId);
        vm.prank(employer);
        ap.certifySolvency(invoiceId, passed, proof);
    }

    function _payInvoice(bytes32 invoiceId) internal {
        assertTrue(_certifySolvency(invoiceId));
        vm.prank(employer);
        ap.payInvoice(invoiceId);
    }

    function _payBatch(bytes32[] memory ids) internal {
        for (uint256 i; i < ids.length; ++i) {
            assertTrue(_certifySolvency(ids[i]));
        }
        vm.prank(employer);
        ap.payInvoiceBatch(ids);
    }

    // ---------------------------------------------------------------------
    // Invoice creation & homomorphic WHT
    // ---------------------------------------------------------------------

    function test_createInvoice_computesWhtHomomorphically() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6); // 5% WHT

        VeyroInvoicePay.Invoice memory inv = ap.getInvoice(INV_A);
        assertEq(uint8(inv.status), uint8(VeyroInvoicePay.InvoiceStatus.CREATED));
        assertEq(inv.vendor, vendorA);
        assertEq(inv.whtBps, 500);

        assertEq(decrypt(inv.amount, address(ap), "employer"), 10_000e6);
        assertEq(decrypt(inv.wht, address(ap), "employer"), 500e6);
        assertEq(decrypt(inv.net, address(ap), "employer"), 9_500e6);

        // Staged ACL: the vendor cannot decrypt a merely-created invoice.
        vm.expectRevert();
        this.decryptAs(inv.net, address(ap), "vendorA");
    }

    function test_createInvoice_rejectsDuplicateId() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6);

        (externalEuint64 encAmount, bytes memory proof) = encryptUint64(1_000e6, address(ap), employer);
        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(VeyroInvoicePay.InvoiceExists.selector, INV_A));
        ap.createInvoice(INV_A, keccak256("dup"), vendorA, 500, encAmount, proof);
    }

    function test_createInvoice_validatesVendorAndRate() public {
        // Checks happen before the encrypted amount is read, so a dummy handle is enough.
        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.ZeroVendor.selector);
        ap.createInvoice(INV_A, keccak256("ref"), address(0), 500, externalEuint64.wrap(bytes32(0)), "");

        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(VeyroInvoicePay.BpsTooHigh.selector, 10_001));
        ap.createInvoice(INV_A, keccak256("ref"), vendorA, 10_001, externalEuint64.wrap(bytes32(0)), "");
    }

    function test_aclIsolation_vendorCannotDecryptAnotherVendorsInvoice() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6);
        VeyroInvoicePay.Invoice memory inv = ap.getInvoice(INV_A);

        vm.expectRevert();
        this.decryptAs(inv.net, address(ap), "vendorB");
    }

    function test_onlyOwner_canCallEveryFunction() public {
        bytes memory expected = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker);

        vm.startPrank(attacker);

        vm.expectRevert(expected);
        ap.createInvoice(INV_A, keccak256("ref"), vendorA, 500, externalEuint64.wrap(bytes32(0)), "");
        vm.expectRevert(expected);
        ap.requestSolvencyCheck(INV_A);
        vm.expectRevert(expected);
        ap.certifySolvency(INV_A, true, "");
        vm.expectRevert(expected);
        ap.payInvoice(INV_A);
        vm.expectRevert(expected);
        ap.payInvoiceBatch(new bytes32[](0));
        vm.expectRevert(expected);
        ap.cancelInvoice(INV_A);
        vm.expectRevert(expected);
        ap.remitTax(attacker);
        vm.expectRevert(expected);
        ap.pause();
        vm.expectRevert(expected);
        ap.unpause();

        vm.stopPrank();
    }

    // ---------------------------------------------------------------------
    // Settlement & WHT escrow
    // ---------------------------------------------------------------------

    function test_payInvoice_transfersNetAndEscrowsWht() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6);

        _payInvoice(INV_A);

        VeyroInvoicePay.Invoice memory inv = ap.getInvoice(INV_A);
        assertEq(uint8(inv.status), uint8(VeyroInvoicePay.InvoiceStatus.PAID));
        assertTrue(inv.paidAt > 0);

        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorA), address(cUSDC), "vendorA"), 9_500e6);
        // Payment grants the vendor ACL to amount/WHT/net.
        assertEq(decrypt(inv.amount, address(ap), "vendorA"), 10_000e6);
        assertEq(decrypt(inv.wht, address(ap), "vendorA"), 500e6);
        assertEq(decrypt(inv.net, address(ap), "vendorA"), 9_500e6);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 500e6);
    }

    function test_payInvoice_preventsDoublePayment() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6);

        _payInvoice(INV_A);

        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.InvoiceNotPayable.selector);
        ap.payInvoice(INV_A);
    }

    function test_payInvoiceBatch_settlesAtomicallyAndAccumulatesEscrow() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6); // wht 500, net 9,500
        _createInvoice(INV_B, vendorB, 1000, 4_000e6); // wht 400, net 3,600

        bytes32[] memory ids = new bytes32[](2);
        ids[0] = INV_A;
        ids[1] = INV_B;

        _payBatch(ids);

        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorA), address(cUSDC), "vendorA"), 9_500e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorB), address(cUSDC), "vendorB"), 3_600e6);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 900e6);
    }

    function test_payInvoiceBatch_isAtomicWhenOneInvoiceCannotPay() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6); // wht 500
        _createInvoice(INV_B, vendorB, 1000, 4_000e6); // wht 400

        // Pay A on its own first.
        _payInvoice(INV_A);

        // A batch containing the already-paid A and unpaid B must revert as a whole.
        bytes32[] memory ids = new bytes32[](2);
        ids[0] = INV_A;
        ids[1] = INV_B;
        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.InvoiceNotPayable.selector);
        ap.payInvoiceBatch(ids);

        // Nothing changed: B is still payable and the escrow still holds only A's WHT.
        assertEq(uint8(ap.getInvoice(INV_B).status), uint8(VeyroInvoicePay.InvoiceStatus.CREATED));
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 500e6);

        bytes32[] memory onlyB = new bytes32[](1);
        onlyB[0] = INV_B;
        _payBatch(onlyB);
        assertEq(uint8(ap.getInvoice(INV_B).status), uint8(VeyroInvoicePay.InvoiceStatus.PAID));
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 900e6);
    }

    function test_payInvoiceBatch_rejectsEmptyBatch() public {
        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.EmptyBatch.selector);
        ap.payInvoiceBatch(new bytes32[](0));
    }

    function test_cancelInvoice_blocksPayment() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6);

        vm.prank(employer);
        ap.cancelInvoice(INV_A);
        assertEq(uint8(ap.getInvoice(INV_A).status), uint8(VeyroInvoicePay.InvoiceStatus.CANCELLED));

        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.InvoiceNotPayable.selector);
        ap.payInvoice(INV_A);

        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.InvoiceNotCancellable.selector);
        ap.cancelInvoice(INV_A);
    }

    function test_cancelInvoice_revertsAfterPayment() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6);
        _payInvoice(INV_A);

        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.InvoiceNotCancellable.selector);
        ap.cancelInvoice(INV_A);
    }

    // ---------------------------------------------------------------------
    // Invariants, boundaries and fuzz
    // ---------------------------------------------------------------------

    function test_invariants_escrowEqualsSumOfPaidWht() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6); // wht 500, net 9,500
        _createInvoice(INV_B, vendorB, 1000, 4_000e6); // wht 400, net 3,600
        _createInvoice(INV_C, vendorA, 250, 2_000e6); // wht 50, never paid

        bytes32[] memory ids = new bytes32[](2);
        ids[0] = INV_A;
        ids[1] = INV_B;
        _payBatch(ids);
        vm.prank(employer);
        ap.cancelInvoice(INV_C);

        // Escrow equals the WHT of paid invoices only.
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 900e6);
        // Paid vendors received exactly net amounts.
        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorA), address(cUSDC), "vendorA"), 9_500e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorB), address(cUSDC), "vendorB"), 3_600e6);
        // Cancelled invoice cannot be paid afterwards.
        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.InvoiceNotPayable.selector);
        ap.payInvoice(INV_C);
    }

    function test_boundaries_zeroAndFullWithholding() public {
        // 0% withholding: nothing goes to escrow, vendor receives the full amount.
        _createInvoice(INV_A, vendorA, 0, 1_000e6);
        VeyroInvoicePay.Invoice memory zero = ap.getInvoice(INV_A);
        assertEq(decrypt(zero.wht, address(ap), "employer"), 0);
        assertEq(decrypt(zero.net, address(ap), "employer"), 1_000e6);
        _payInvoice(INV_A);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorA), address(cUSDC), "vendorA"), 1_000e6);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 0);

        // 100% withholding: everything goes to escrow.
        _createInvoice(INV_B, vendorB, 10_000, 2_500e6);
        VeyroInvoicePay.Invoice memory full = ap.getInvoice(INV_B);
        assertEq(decrypt(full.wht, address(ap), "employer"), 2_500e6);
        assertEq(decrypt(full.net, address(ap), "employer"), 0);
        _payInvoice(INV_B);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 2_500e6);
    }

    function testFuzz_whtMath_matchesFloor(uint64 amount, uint16 whtBps) public {
        // Full euint64 range: WHT math must not overflow before division.
        whtBps = uint16(bound(whtBps, 0, 10_000));

        _createInvoice(INV_A, vendorA, whtBps, amount);

        uint64 expectedWht = uint64((uint256(amount) * whtBps) / 10_000);
        uint64 expectedNet = amount - expectedWht;

        VeyroInvoicePay.Invoice memory inv = ap.getInvoice(INV_A);
        assertEq(decrypt(inv.amount, address(ap), "employer"), amount);
        assertEq(decrypt(inv.wht, address(ap), "employer"), expectedWht);
        assertEq(decrypt(inv.net, address(ap), "employer"), expectedNet);
        vm.expectRevert();
        this.decryptAs(inv.net, address(ap), "vendorA");
    }

    // ---------------------------------------------------------------------
    // Emergency pause
    // ---------------------------------------------------------------------

    function test_pause_blocksNewInvoicesAndPayments_butNotCancellation() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6);

        vm.prank(employer);
        ap.pause();
        assertTrue(ap.paused());

        // New invoices and payments are blocked while paused (modifier runs before the body).
        vm.prank(employer);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        ap.createInvoice(INV_B, keccak256("ref"), vendorB, 500, externalEuint64.wrap(bytes32(0)), "");

        vm.prank(employer);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        ap.payInvoice(INV_A);

        bytes32[] memory one = new bytes32[](1);
        one[0] = INV_A;
        vm.prank(employer);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        ap.payInvoiceBatch(one);

        // Cancelling an unpaid invoice is allowed while paused.
        vm.prank(employer);
        ap.cancelInvoice(INV_A);
        assertEq(uint8(ap.getInvoice(INV_A).status), uint8(VeyroInvoicePay.InvoiceStatus.CANCELLED));

        // Unpause and settle a new invoice end-to-end.
        vm.prank(employer);
        ap.unpause();
        assertFalse(ap.paused());

        _createInvoice(INV_B, vendorB, 500, 4_000e6);
        _payInvoice(INV_B);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorB), address(cUSDC), "vendorB"), 3_800e6);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 200e6);
    }

    function test_createInvoice_rejectsZeroIdsAndDuplicateReference() public {
        vm.startPrank(employer);
        vm.expectRevert(VeyroInvoicePay.ZeroInvoiceId.selector);
        ap.createInvoice(bytes32(0), keccak256("ref"), vendorA, 500, externalEuint64.wrap(bytes32(0)), "");
        vm.expectRevert(VeyroInvoicePay.ZeroReferenceHash.selector);
        ap.createInvoice(INV_A, bytes32(0), vendorA, 500, externalEuint64.wrap(bytes32(0)), "");
        vm.stopPrank();

        _createInvoice(INV_A, vendorA, 500, 1_000e6);
        (externalEuint64 encAmount, bytes memory proof) = encryptUint64(1_000e6, address(ap), employer);
        vm.prank(employer);
        vm.expectRevert(
            abi.encodeWithSelector(VeyroInvoicePay.DuplicateReferenceHash.selector, keccak256(abi.encode(INV_A)))
        );
        ap.createInvoice(INV_B, keccak256(abi.encode(INV_A)), vendorB, 500, encAmount, proof);
    }

    function test_payInvoiceBatch_rejectsMoreThanMaxBatch() public {
        bytes32[] memory ids = new bytes32[](11);
        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(VeyroInvoicePay.BadBatchSize.selector, 11));
        ap.payInvoiceBatch(ids);
    }

    function test_vaultAcceptsConfidentialTransferAndCallDeposit() public {
        vm.warp(block.timestamp + 6 minutes);
        vm.startPrank(employer);
        usdc.faucet();
        cUSDC.wrap(employer, 1_000e6);
        (externalEuint64 encAmount, bytes memory proof) = encryptUint64(1_000e6, address(cUSDC), employer);
        cUSDC.confidentialTransferAndCall(address(ap), encAmount, proof, "");
        vm.stopPrank();
    }

    function test_onConfidentialTransferReceived_rejectsNonTokenCaller() public {
        vm.prank(attacker);
        vm.expectRevert(VeyroInvoicePay.NotPaymentToken.selector);
        ap.onConfidentialTransferReceived(address(0), attacker, euint64.wrap(bytes32(0)), "");
    }

    function test_remitTax_transfersEscrowAndClearsLedger() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6);
        _payInvoice(INV_A);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 500e6);

        address taxAuthority = makeAddr("taxAuthority");
        vm.prank(employer);
        ap.remitTax(taxAuthority);

        assertEq(decrypt(cUSDC.confidentialBalanceOf(taxAuthority), address(cUSDC), "taxAuthority"), 500e6);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 0);
    }

    function test_solvency_underfundedInvoiceCannotPay_thenFundingAllowsRetry() public {
        _createInvoice(INV_A, vendorA, 0, 50_001e6); // vault holds 50,000

        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.SolvencyNotPassed.selector);
        ap.payInvoice(INV_A);

        assertFalse(_certifySolvency(INV_A));
        assertEq(uint8(ap.getInvoice(INV_A).status), uint8(VeyroInvoicePay.InvoiceStatus.CREATED));
        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.SolvencyNotPassed.selector);
        ap.payInvoice(INV_A);
        assertFalse(ap.getInvoice(INV_A).reservationActive);

        vm.warp(block.timestamp + 6 minutes);
        vm.startPrank(employer);
        usdc.faucet();
        cUSDC.wrap(address(ap), 1_000e6);
        vm.stopPrank();
        assertTrue(_certifySolvency(INV_A));
        vm.prank(employer);
        ap.payInvoice(INV_A);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorA), address(cUSDC), "vendorA"), 50_001e6);
        assertEq(decrypt(ap.getReservedGross(), address(ap), "employer"), 0);
    }

    function test_solvency_batchExhaustionAndCancelRelease() public {
        _createInvoice(INV_A, vendorA, 0, 30_000e6);
        _createInvoice(INV_B, vendorB, 0, 30_000e6); // together exceed the 50,000 balance

        (bool passedA, bytes memory proofA) = _requestSolvency(INV_A);
        (bool passedB, bytes memory proofB) = _requestSolvency(INV_B);
        assertTrue(passedA);
        assertTrue(passedB);
        vm.prank(employer);
        ap.certifySolvency(INV_A, passedA, proofA);
        // Stale: computed before A's reservation existed.
        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.StaleSolvencyCertificate.selector);
        ap.certifySolvency(INV_B, passedB, proofB);
        assertFalse(_certifySolvency(INV_B));

        bytes32[] memory ids = new bytes32[](2);
        ids[0] = INV_A;
        ids[1] = INV_B;
        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.SolvencyNotPassed.selector);
        ap.payInvoiceBatch(ids);
        // Atomic: A was not paid either.
        assertEq(uint8(ap.getInvoice(INV_A).status), uint8(VeyroInvoicePay.InvoiceStatus.CREATED));

        // Cancelling A releases the reservation; B can now certify and pay.
        vm.prank(employer);
        ap.cancelInvoice(INV_A);
        assertEq(decrypt(ap.getReservedGross(), address(ap), "employer"), 0);
        _payInvoice(INV_B);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorB), address(cUSDC), "vendorB"), 30_000e6);
    }

    function test_solvency_whtEscrowCountsAgainstAvailableBalance() public {
        // Gross 40,000, WHT 4,000, net 36,000: balance 14,000, escrow 4,000, available 10,000.
        _createInvoice(INV_A, vendorA, 1000, 40_000e6);
        _payInvoice(INV_A);

        _createInvoice(INV_B, vendorB, 0, 12_000e6); // fits balance but not available
        assertFalse(_certifySolvency(INV_B));

        _createInvoice(INV_C, vendorA, 0, 10_000e6);
        assertTrue(_certifySolvency(INV_C));
    }

    function test_solvency_certificateCannotReplay() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6);
        (bool passed, bytes memory proof) = _requestSolvency(INV_A);
        assertTrue(passed);
        vm.prank(employer);
        ap.certifySolvency(INV_A, passed, proof);
        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.SolvencyAlreadyReserved.selector);
        ap.certifySolvency(INV_A, passed, proof);
        vm.prank(employer);
        vm.expectRevert(VeyroInvoicePay.SolvencyAlreadyReserved.selector);
        ap.requestSolvencyCheck(INV_A);
    }

    /// @dev External self-call wrapper so `vm.expectRevert` can catch SDK decryption reverts.
    function decryptAs(euint64 handle, address contractAddress, string memory walletLabel) external returns (uint64) {
        return decrypt(handle, contractAddress, walletLabel);
    }
}
