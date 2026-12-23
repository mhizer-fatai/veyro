// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";

import {MockUSDT} from "../src/MockUSDT.sol";
import {VeyroUSD} from "../src/VeyroUSD.sol";

/**
 * @title VeyroUSDTest
 * @notice Verifies the ERC-7984 confidential stablecoin lifecycle:
 *         faucet -> shield (wrap) -> encrypted transfer -> public-decrypt unwrap.
 */
contract VeyroUSDTest is TestFhevm {
    MockUSDT internal usdt;
    VeyroUSD internal cUSDT;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public override {
        super.setUp();
        usdt = new MockUSDT();
        cUSDT = new VeyroUSD(IERC20(address(usdt)), "Veyro Confidential USDT", "cUSDT", "https://veyro.xyz/cusdt");

        vm.startPrank(alice);
        usdt.faucet();
        usdt.approve(address(cUSDT), type(uint256).max);
        vm.stopPrank();
    }

    function test_faucet_mintsAndEnforcesCooldown() public view {
        assertEq(usdt.balanceOf(alice), 100_000e6);
        assertEq(usdt.decimals(), 6);
    }

    function test_faucet_revertsDuringCooldown() public {
        vm.prank(alice);
        vm.expectRevert(bytes("MockUSDT: faucet cooldown"));
        usdt.faucet();
    }

    function test_wrap_shieldsBalanceIntoEncryptedCUSDT() public {
        vm.prank(alice);
        cUSDT.wrap(alice, 5_000e6);

        assertEq(usdt.balanceOf(alice), 95_000e6);
        assertEq(usdt.balanceOf(address(cUSDT)), 5_000e6);
        assertEq(decrypt(cUSDT.confidentialBalanceOf(alice), address(cUSDT), "alice"), 5_000e6);
    }

    function test_wrapViaTransferAndCall_singleTransaction() public {
        vm.prank(alice);
        usdt.transferAndCall(address(cUSDT), 2_000e6, "");

        assertEq(decrypt(cUSDT.confidentialBalanceOf(alice), address(cUSDT), "alice"), 2_000e6);
    }

    function test_confidentialTransfer_movesEncryptedAmount() public {
        vm.startPrank(alice);
        cUSDT.wrap(alice, 5_000e6);
        (externalEuint64 encAmount, bytes memory inputProof) = encryptUint64(1_250e6, address(cUSDT), alice);
        cUSDT.confidentialTransfer(bob, encAmount, inputProof);

        assertEq(decrypt(cUSDT.confidentialBalanceOf(alice), address(cUSDT), "alice"), 3_750e6);
        assertEq(decrypt(cUSDT.confidentialBalanceOf(bob), address(cUSDT), "bob"), 1_250e6);
        vm.stopPrank();
    }

    function test_confidentialTransfer_insufficientBalanceTransfersZero() public {
        vm.startPrank(alice);
        cUSDT.wrap(alice, 1_000e6);
        (externalEuint64 encAmount, bytes memory inputProof) = encryptUint64(9_000e6, address(cUSDT), alice);
        cUSDT.confidentialTransfer(bob, encAmount, inputProof);

        assertEq(decrypt(cUSDT.confidentialBalanceOf(alice), address(cUSDT), "alice"), 1_000e6);
        assertEq(decrypt(cUSDT.confidentialBalanceOf(bob), address(cUSDT), "bob"), 0);
        vm.stopPrank();
    }

    function test_unwrap_publicDecryptAndFinalizeRedeemsUnderlying() public {
        vm.startPrank(alice);
        cUSDT.wrap(alice, 4_000e6);

        (externalEuint64 encAmount, bytes memory inputProof) = encryptUint64(1_500e6, address(cUSDT), alice);
        bytes32 unwrapId = cUSDT.unwrap(alice, alice, encAmount, inputProof);

        (uint64 clearAmount, bytes memory decryptionProof) = decryptPublicWithSignatures(euint64.wrap(unwrapId));
        assertEq(clearAmount, 1_500e6);

        cUSDT.finalizeUnwrap(unwrapId, clearAmount, decryptionProof);
        vm.stopPrank();

        assertEq(usdt.balanceOf(alice), 97_500e6);
        assertEq(decrypt(cUSDT.confidentialBalanceOf(alice), address(cUSDT), "alice"), 2_500e6);
    }

    function test_aclIsolation_cannotDecryptAnotherUsersBalance() public {
        vm.prank(alice);
        cUSDT.wrap(alice, 1_000e6);
        euint64 balance = cUSDT.confidentialBalanceOf(alice);

        vm.expectRevert();
        this.decryptAs(balance, address(cUSDT), "bob");
    }

    /// @dev External self-call wrapper so `vm.expectRevert` can catch SDK decryption reverts.
    function decryptAs(euint64 handle, address contractAddress, string memory walletLabel) external returns (uint64) {
        return decrypt(handle, contractAddress, walletLabel);
    }
}
