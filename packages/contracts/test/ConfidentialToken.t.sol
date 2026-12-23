// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";

import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockConfidentialWrapper} from "./mocks/MockConfidentialWrapper.sol";

/**
 * @title ConfidentialTokenTest
 * @notice Verifies the ERC-7984 confidential token lifecycle used in production with Zama's
 *         official ConfidentialWrapper (emulated locally by MockConfidentialWrapper):
 *         faucet -> shield (wrap) -> encrypted transfer -> public-decrypt unwrap.
 */
contract ConfidentialTokenTest is TestFhevm {
    MockUSDC internal usdc;
    MockConfidentialWrapper internal cUSDC;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public override {
        super.setUp();
        usdc = new MockUSDC();
        cUSDC = new MockConfidentialWrapper(
            IERC20(address(usdc)),
            "Confidential USDC (Mock)",
            "cUSDCMock",
            "https://veyro.xyz/cusdc"
        );

        vm.startPrank(alice);
        usdc.faucet();
        usdc.approve(address(cUSDC), type(uint256).max);
        vm.stopPrank();
    }

    function test_faucet_mintsTestUSDC() public view {
        assertEq(usdc.balanceOf(alice), 100_000e6);
        assertEq(usdc.decimals(), 6);
    }

    function test_faucet_revertsDuringCooldown() public {
        vm.prank(alice);
        vm.expectRevert(bytes("MockUSDC: faucet cooldown"));
        usdc.faucet();
    }

    function test_wrap_shieldsBalanceIntoEncryptedCUSDC() public {
        vm.prank(alice);
        cUSDC.wrap(alice, 5_000e6);

        assertEq(usdc.balanceOf(alice), 95_000e6);
        assertEq(usdc.balanceOf(address(cUSDC)), 5_000e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 5_000e6);
    }

    function test_wrapViaTransferAndCall_singleTransaction() public {
        vm.prank(alice);
        usdc.transferAndCall(address(cUSDC), 2_000e6, "");

        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 2_000e6);
    }

    function test_confidentialTransfer_movesEncryptedAmount() public {
        vm.startPrank(alice);
        cUSDC.wrap(alice, 5_000e6);
        (externalEuint64 encAmount, bytes memory inputProof) = encryptUint64(1_250e6, address(cUSDC), alice);
        cUSDC.confidentialTransfer(bob, encAmount, inputProof);

        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 3_750e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(bob), address(cUSDC), "bob"), 1_250e6);
        vm.stopPrank();
    }

    function test_confidentialTransfer_insufficientBalanceTransfersZero() public {
        vm.startPrank(alice);
        cUSDC.wrap(alice, 1_000e6);
        (externalEuint64 encAmount, bytes memory inputProof) = encryptUint64(9_000e6, address(cUSDC), alice);
        cUSDC.confidentialTransfer(bob, encAmount, inputProof);

        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 1_000e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(bob), address(cUSDC), "bob"), 0);
        vm.stopPrank();
    }

    function test_unwrap_publicDecryptAndFinalizeRedeemsUnderlying() public {
        vm.startPrank(alice);
        cUSDC.wrap(alice, 4_000e6);

        (externalEuint64 encAmount, bytes memory inputProof) = encryptUint64(1_500e6, address(cUSDC), alice);
        bytes32 unwrapId = cUSDC.unwrap(alice, alice, encAmount, inputProof);

        (uint64 clearAmount, bytes memory decryptionProof) = decryptPublicWithSignatures(euint64.wrap(unwrapId));
        assertEq(clearAmount, 1_500e6);

        cUSDC.finalizeUnwrap(unwrapId, clearAmount, decryptionProof);
        vm.stopPrank();

        assertEq(usdc.balanceOf(alice), 97_500e6);
        assertEq(decrypt(cUSDC.confidentialBalanceOf(alice), address(cUSDC), "alice"), 2_500e6);
    }

    function test_aclIsolation_cannotDecryptAnotherUsersBalance() public {
        vm.prank(alice);
        cUSDC.wrap(alice, 1_000e6);
        euint64 balance = cUSDC.confidentialBalanceOf(alice);

        vm.expectRevert();
        this.decryptAs(balance, address(cUSDC), "bob");
    }

    /// @dev External self-call wrapper so `vm.expectRevert` can catch SDK decryption reverts.
    function decryptAs(euint64 handle, address contractAddress, string memory walletLabel) external returns (uint64) {
        return decrypt(handle, contractAddress, walletLabel);
    }
}
