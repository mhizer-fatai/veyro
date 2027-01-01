// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {TypedValue} from "@fhevm/forge/TypedValue.sol";
import {EncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Vm} from "forge-std/Vm.sol";

import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockConfidentialWrapper} from "./mocks/MockConfidentialWrapper.sol";
import {VeyroVaults} from "../src/VeyroVaults.sol";
import {VeyroPayrollVault} from "../src/VeyroPayrollVault.sol";
import {VeyroInvoicePay} from "../src/VeyroInvoicePay.sol";

/**
 * @title VeyroVaultsTest
 * @notice Verifies per-business vault issuance: one VeyroVaults contract, one payroll vault + one invoice vault
 *         per business wallet, owned by that wallet, sharing the Zama-verified ERC-7984 token.
 */
contract VeyroVaultsTest is TestFhevm {
    MockUSDC internal usdc;
    MockConfidentialWrapper internal cUSDC;
    VeyroVaults internal vaults;

    address internal businessA = makeAddr("businessA");
    address internal businessB = makeAddr("businessB");
    address internal alice = makeAddr("alice");

    function setUp() public override {
        super.setUp();
        usdc = new MockUSDC();
        cUSDC = new MockConfidentialWrapper(IERC20(address(usdc)), "Veyro Confidential USDC", "cUSDC", "https://veyro.xyz/cusdc");
        vaults = new VeyroVaults(IERC7984(address(cUSDC)));
    }

    function test_constructor_rejectsZeroToken() public {
        vm.expectRevert(VeyroVaults.ZeroToken.selector);
        new VeyroVaults(IERC7984(address(0)));
    }

    function test_paymentToken_isFixed() public view {
        assertEq(address(vaults.paymentToken()), address(cUSDC));
    }

    function test_getVaults_zeroBeforeCreation() public view {
        (address vault, address pay) = vaults.getVaults(businessA);
        assertEq(vault, address(0));
        assertEq(pay, address(0));
        assertEq(vaults.payrollVaultOf(businessA), address(0));
        assertEq(vaults.invoicePayOf(businessA), address(0));
    }

    function test_createBusinessVaults_deploysOwnedPairAndRegisters() public {
        vm.recordLogs();
        vm.prank(businessA);
        (address vault, address pay) = vaults.createBusinessVaults();

        assertTrue(vault != address(0));
        assertTrue(pay != address(0));
        assertTrue(vault != pay);

        // Registry
        assertEq(vaults.payrollVaultOf(businessA), vault);
        assertEq(vaults.invoicePayOf(businessA), pay);
        (address gotVault, address gotPay) = vaults.getVaults(businessA);
        assertEq(gotVault, vault);
        assertEq(gotPay, pay);

        // Ownership + token wiring
        VeyroPayrollVault v = VeyroPayrollVault(vault);
        VeyroInvoicePay p = VeyroInvoicePay(pay);
        assertEq(v.owner(), businessA);
        assertEq(p.owner(), businessA);
        assertEq(address(v.paymentToken()), address(cUSDC));
        assertEq(address(p.paymentToken()), address(cUSDC));

        // Event
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig = keccak256("BusinessVaultsCreated(address,address,address,uint64)");
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(vaults) && logs[i].topics[0] == sig) {
                assertEq(logs[i].topics[1], bytes32(uint256(uint160(businessA))));
                assertEq(logs[i].topics[2], bytes32(uint256(uint160(vault))));
                assertEq(logs[i].topics[3], bytes32(uint256(uint160(pay))));
                (uint64 ts) = abi.decode(logs[i].data, (uint64));
                assertGt(ts, 0);
                found = true;
            }
        }
        assertTrue(found, "BusinessVaultsCreated not emitted");
    }

    function test_createBusinessVaults_isOnePairPerBusiness() public {
        vm.prank(businessA);
        (address vaultA, address payA) = vaults.createBusinessVaults();
        vm.prank(businessB);
        (address vaultB, address payB) = vaults.createBusinessVaults();

        assertTrue(vaultA != vaultB && payA != payB);
        assertEq(VeyroPayrollVault(vaultB).owner(), businessB);
        assertEq(VeyroInvoicePay(payB).owner(), businessB);

        // Registry stays separated per business.
        (address gotVault, address gotPay) = vaults.getVaults(businessA);
        assertEq(gotVault, vaultA);
        assertEq(gotPay, payA);

        // A second call from the same business is rejected.
        vm.prank(businessA);
        vm.expectRevert(abi.encodeWithSelector(VeyroVaults.VaultsAlreadyCreated.selector, businessA));
        vaults.createBusinessVaults();
    }

    function test_businessVaults_areIsolatedAndFullyFunctional() public {
        vm.prank(businessA);
        (address vaultA, address payA) = vaults.createBusinessVaults();
        vm.prank(businessB);
        (address vaultB, address payB) = vaults.createBusinessVaults();

        // Business A cannot call admin functions on business B's vaults.
        vm.startPrank(businessA);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, businessA));
        VeyroPayrollVault(vaultB).pause();
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, businessA));
        VeyroInvoicePay(payB).pause();
        vm.stopPrank();

        _runPayroll(vaultA);
        _runInvoice(payA);

        // Business B's vault never saw business A's run.
        assertEq(uint8(VeyroPayrollVault(vaultB).getRun(keccak256("business-a-run")).status), 0);
    }

    function _runPayroll(address vaultA) internal {
        VeyroPayrollVault vA = VeyroPayrollVault(vaultA);

        vm.startPrank(businessA);
        usdc.faucet();
        usdc.approve(address(cUSDC), type(uint256).max);
        cUSDC.wrap(vaultA, 10_000e6);
        vm.stopPrank();

        (externalEuint64 encCap, bytes memory capProof) = encryptUint64(5_000e6, vaultA, businessA);
        vm.prank(businessA);
        vA.setBudgetCap(encCap, capProof);

        bytes32 runId = keccak256("business-a-run");
        _createVaultRun(vA, runId);

        vm.prank(businessA);
        vA.requestBudgetCheck(runId);
        (bool passed, bytes memory proof) = decryptPublicWithSignatures(vA.withinBudget(runId));
        assertTrue(passed);
        vm.prank(businessA);
        vA.certifyBudget(runId, passed, proof);
        vm.prank(businessA);
        vA.requestSolvencyCheck(runId);
        (bool solvent, bytes memory solvencyProof) = decryptPublicWithSignatures(vA.solvent(runId));
        assertTrue(solvent);
        vm.startPrank(businessA);
        vA.certifySolvency(runId, solvent, solvencyProof);
        vA.executePayrollRun(runId);
        vm.stopPrank();

        assertEq(uint8(vA.getRun(runId).status), uint8(VeyroPayrollVault.RunStatus.EXECUTED));
        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 950e6);
        assertEq(decrypt(vA.getTaxEscrow(), vaultA, "businessA"), 50e6);
    }

    function _createVaultRun(VeyroPayrollVault vA, bytes32 runId) internal {
        TypedValue[] memory vals = new TypedValue[](1);
        vals[0] = tvUint64(1_000e6);
        EncryptedInput memory input = encryptValues(vals, address(vA), businessA);
        externalEuint64[] memory grosses = new externalEuint64[](1);
        grosses[0] = input.externalEuint64At(0);
        address[] memory employees = new address[](1);
        employees[0] = alice;
        uint16[] memory bps = new uint16[](1);
        bps[0] = 500;
        vm.prank(businessA);
        vA.createPayrollRun(runId, "A payroll", employees, grosses, bps, input.inputProof());
    }

    function _runInvoice(address payA) internal {
        VeyroInvoicePay pA = VeyroInvoicePay(payA);

        vm.prank(businessA);
        cUSDC.wrap(payA, 5_000e6);

        (externalEuint64 encInv, bytes memory invProof) = encryptUint64(2_000e6, payA, businessA);
        bytes32 invoiceId = keccak256("business-a-invoice");
        vm.prank(businessA);
        pA.createInvoice(invoiceId, keccak256("ref"), businessB, 500, encInv, invProof);

        vm.prank(businessA);
        pA.requestSolvencyCheck(invoiceId);
        (bool solvent, bytes memory solvencyProof) = decryptPublicWithSignatures(pA.solvent(invoiceId));
        assertTrue(solvent);
        vm.startPrank(businessA);
        pA.certifySolvency(invoiceId, solvent, solvencyProof);
        pA.payInvoice(invoiceId);
        vm.stopPrank();

        assertEq(uint8(pA.getInvoice(invoiceId).status), uint8(VeyroInvoicePay.InvoiceStatus.PAID));
        assertEq(decrypt(cUSDC.confidentialBalanceOf(businessB), address(cUSDC), "businessB"), 1_900e6);
        assertEq(decrypt(pA.getTaxEscrow(), payA, "businessA"), 100e6);
    }
}
