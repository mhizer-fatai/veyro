// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockConfidentialWrapper} from "./mocks/MockConfidentialWrapper.sol";
import {VeyroComplianceACL} from "../src/VeyroComplianceACL.sol";
import {VeyroInvoicePay} from "../src/VeyroInvoicePay.sol";

/**
 * @title VeyroInvoicePayTest
 * @notice End-to-end verification of confidential B2B invoice-to-pay (Accounts Payable):
 *         encrypted invoice -> homomorphic WHT split -> confidential settlement ->
 *         WHT tax escrow -> auditor access & vendor selective disclosure.
 */
contract VeyroInvoicePayTest is TestFhevm {
    MockUSDC internal usdc;
    MockConfidentialWrapper internal cUSDC;
    VeyroComplianceACL internal acl;
    VeyroInvoicePay internal ap;

    address internal employer = makeAddr("employer");
    address internal apClerk = makeAddr("apClerk");
    address internal vendorA = makeAddr("vendorA");
    address internal vendorB = makeAddr("vendorB");
    address internal auditor = makeAddr("auditor");
    address internal lender = makeAddr("lender");

    bytes32 internal constant INV_A = keccak256("INV-2026-001");
    bytes32 internal constant INV_B = keccak256("INV-2026-002");

    function setUp() public override {
        super.setUp();

        usdc = new MockUSDC();
        cUSDC = new MockConfidentialWrapper(IERC20(address(usdc)), "Veyro Confidential USDC", "cUSDC", "https://veyro.xyz/cusdc");
        acl = new VeyroComplianceACL();
        ap = new VeyroInvoicePay(IERC7984(address(cUSDC)), acl, employer);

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

    function _createInvoice(
        bytes32 invoiceId,
        address vendor,
        uint16 whtBps,
        uint64 amount,
        address submitter
    ) internal {
        (externalEuint64 encAmount, bytes memory proof) = encryptUint64(amount, address(ap), submitter);
        vm.prank(submitter);
        ap.createInvoice(invoiceId, keccak256("ref"), vendor, whtBps, encAmount, proof);
    }

    // ---------------------------------------------------------------------
    // Invoice creation & homomorphic WHT
    // ---------------------------------------------------------------------

    function test_createInvoice_computesWhtHomomorphically() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer); // 5% WHT

        VeyroInvoicePay.Invoice memory inv = ap.getInvoice(INV_A);
        assertEq(uint8(inv.status), uint8(VeyroInvoicePay.InvoiceStatus.CREATED));
        assertEq(inv.vendor, vendorA);
        assertEq(inv.whtBps, 500);

        assertEq(decrypt(inv.amount, address(ap), "employer"), 10_000e6);
        assertEq(decrypt(inv.wht, address(ap), "employer"), 500e6);
        assertEq(decrypt(inv.net, address(ap), "employer"), 9_500e6);

        // Vendor can decrypt their own invoice amounts and WHT credit.
        assertEq(decrypt(inv.amount, address(ap), "vendorA"), 10_000e6);
        assertEq(decrypt(inv.wht, address(ap), "vendorA"), 500e6);
        assertEq(decrypt(inv.net, address(ap), "vendorA"), 9_500e6);
    }

    function test_createInvoice_rejectsDuplicateId() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer);

        (externalEuint64 encAmount, bytes memory proof) = encryptUint64(1_000e6, address(ap), employer);
        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: invoice exists"));
        ap.createInvoice(INV_A, keccak256("dup"), vendorA, 500, encAmount, proof);
    }

    function test_aclIsolation_vendorCannotDecryptAnotherVendorsInvoice() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer);
        VeyroInvoicePay.Invoice memory inv = ap.getInvoice(INV_A);

        vm.expectRevert();
        this.decryptAs(inv.net, address(ap), "vendorB");
    }

    // ---------------------------------------------------------------------
    // Settlement & WHT escrow
    // ---------------------------------------------------------------------

    function test_payInvoice_transfersNetAndEscrowsWht() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer);

        vm.prank(employer);
        ap.payInvoice(INV_A);

        VeyroInvoicePay.Invoice memory inv = ap.getInvoice(INV_A);
        assertEq(uint8(inv.status), uint8(VeyroInvoicePay.InvoiceStatus.PAID));
        assertTrue(inv.paidAt > 0);

        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorA), address(cUSDC), "vendorA"), 9_500e6);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 500e6);
    }

    function test_payInvoice_preventsDoublePayment() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer);

        vm.prank(employer);
        ap.payInvoice(INV_A);

        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: invoice not payable"));
        ap.payInvoice(INV_A);
    }

    function test_payInvoiceBatch_settlesAtomicallyAndAccumulatesEscrow() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer); // wht 500, net 9,500
        _createInvoice(INV_B, vendorB, 1000, 4_000e6, employer); // wht 400, net 3,600

        bytes32[] memory ids = new bytes32[](2);
        ids[0] = INV_A;
        ids[1] = INV_B;

        vm.prank(employer);
        ap.payInvoiceBatch(ids);

        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorA), address(cUSDC), "vendorA"), 9_500e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(vendorB), address(cUSDC), "vendorB"), 3_600e6);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "employer"), 900e6);
    }

    function test_cancelInvoice_blocksPayment() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer);

        vm.prank(employer);
        ap.cancelInvoice(INV_A);
        assertEq(uint8(ap.getInvoice(INV_A).status), uint8(VeyroInvoicePay.InvoiceStatus.CANCELLED));

        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: invoice not payable"));
        ap.payInvoice(INV_A);
    }

    // ---------------------------------------------------------------------
    // Auditor access
    // ---------------------------------------------------------------------

    function test_auditorAccess_requiresApprovalAndDecryptsInvoiceAndEscrow() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer);

        vm.prank(employer);
        vm.expectRevert(bytes("Veyro: not approved auditor"));
        ap.grantAuditorAccess(INV_A, lender);

        vm.prank(employer);
        ap.setAuditor(auditor, true);
        assertTrue(acl.isAuditor(address(ap), auditor));

        vm.prank(employer);
        ap.grantAuditorAccess(INV_A, auditor);

        // Pay after auditor is approved: escrow handle rotates and propagates.
        vm.prank(employer);
        ap.payInvoice(INV_A);

        VeyroInvoicePay.Invoice memory inv = ap.getInvoice(INV_A);
        assertEq(decrypt(inv.net, address(ap), "auditor"), 9_500e6);
        assertEq(decrypt(inv.wht, address(ap), "auditor"), 500e6);
        assertEq(decrypt(ap.getTaxEscrow(), address(ap), "auditor"), 500e6);
    }

    // ---------------------------------------------------------------------
    // Vendor selective disclosure
    // ---------------------------------------------------------------------

    function test_vendorDisclosure_timeBoxedAfterPayment() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer);

        uint64 expiresAt = uint64(block.timestamp + 30 days);

        // Cannot disclose before settlement.
        vm.prank(vendorA);
        vm.expectRevert(bytes("Veyro: invoice not paid"));
        ap.grantInvoiceDisclosure(INV_A, lender, expiresAt);

        vm.prank(employer);
        ap.payInvoice(INV_A);

        // Only the vendor may grant disclosure.
        vm.prank(vendorB);
        vm.expectRevert(bytes("Veyro: not vendor"));
        ap.grantInvoiceDisclosure(INV_A, lender, expiresAt);

        vm.prank(vendorA);
        bytes32 grantId = ap.grantInvoiceDisclosure(INV_A, lender, expiresAt);
        assertTrue(ap.isDisclosureValid(grantId));

        VeyroInvoicePay.Invoice memory inv = ap.getInvoice(INV_A);
        assertEq(decrypt(inv.net, address(ap), "lender"), 9_500e6);
        assertEq(decrypt(inv.amount, address(ap), "lender"), 10_000e6);
        assertEq(decrypt(inv.wht, address(ap), "lender"), 500e6);

        // Expires.
        vm.warp(expiresAt + 1);
        assertFalse(ap.isDisclosureValid(grantId));
    }

    function test_vendorDisclosure_revoke() public {
        _createInvoice(INV_A, vendorA, 500, 10_000e6, employer);
        vm.prank(employer);
        ap.payInvoice(INV_A);

        uint64 expiresAt = uint64(block.timestamp + 7 days);
        vm.prank(vendorA);
        bytes32 grantId = ap.grantInvoiceDisclosure(INV_A, lender, expiresAt);

        vm.prank(vendorB);
        vm.expectRevert(bytes("Veyro: not grantor"));
        ap.revokeInvoiceDisclosure(grantId);

        vm.prank(vendorA);
        ap.revokeInvoiceDisclosure(grantId);
        assertFalse(ap.isDisclosureValid(grantId));
    }

    // ---------------------------------------------------------------------
    // Maker / Checker separation
    // ---------------------------------------------------------------------

    function test_makerChecker_clerkCanDraftInvoiceButNotPay() public {
        vm.prank(employer);
        ap.setOperator(apClerk, true);

        _createInvoice(INV_A, vendorA, 500, 10_000e6, apClerk);
        assertEq(uint8(ap.getInvoice(INV_A).status), uint8(VeyroInvoicePay.InvoiceStatus.CREATED));

        vm.prank(apClerk);
        vm.expectRevert();
        ap.payInvoice(INV_A);
    }

    /// @dev External self-call wrapper so `vm.expectRevert` can catch SDK decryption reverts.
    function decryptAs(euint64 handle, address contractAddress, string memory walletLabel) external returns (uint64) {
        return decrypt(handle, contractAddress, walletLabel);
    }
}
