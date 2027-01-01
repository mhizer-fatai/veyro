// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, euint128, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title  VeyroInvoicePay
 * @notice Per-business confidential B2B Accounts Payable vault on BNB Smart Chain.
 *         Deployed by {VeyroVaults} for one business wallet, which is the only owner.
 *
 *         - The owner registers encrypted supplier invoices (amount + WHT computed homomorphically).
 *         - Before settlement, a public 1-bit solvency certificate proves the encrypted vault
 *           balance covers the invoice gross amount plus all active reservations and WHT
 *           escrow. A passing certificate reserves the gross amount, so single and batch
 *           settlements cannot spend the same encrypted balance twice or silently transfer
 *           zero for a certified invoice (absent a non-conforming payment token).
 *         - The owner settles single invoices or batches (status changes are atomic) in the
 *           confidential payment token.
 *         - Withheld tax (WHT) accrues in an encrypted tax escrow ledger.
 *         - Paid invoices expose a public on-chain settlement proof (invoice ID + tx hash) while hiding amounts.
 *         - The owner may pause new invoices and payments in an emergency; pausing never blocks cancellation.
 */
contract VeyroInvoicePay is Ownable, Pausable, ZamaMultiChainConfig, IERC7984Receiver {
    /// @notice Basis-point denominator for withholding tax (100% = 10,000 bps).
    uint64 public constant BPS_DENOMINATOR = 10_000;

    /// @notice Maximum invoices settled in one transaction (matches the web client).
    uint256 public constant MAX_BATCH_SIZE = 10;

    /// @notice Zama-registry-verified ERC-7984 confidential payment token used for settlement
    ///         (e.g. cUSDCMock on BNB Smart Chain Testnet; official cUSDC / cUSDT on BSC Mainnet).
    IERC7984 public immutable paymentToken;

    /// @notice Encrypted withholding-tax escrow balance held inside this contract.
    euint64 private _taxEscrow;

    /// @notice Encrypted gross total reserved by solvency-certified, unpaid invoices.
    euint64 private _reservedGross;

    /// @notice Monotonic epoch binding pending solvency certificates to reservation state.
    uint64 private _solvencyEpoch;

    enum InvoiceStatus {
        NONE,
        CREATED,
        PAID,
        CANCELLED
    }

    struct Invoice {
        bytes32 id;
        bytes32 referenceHash;
        address vendor;
        uint16 whtBps;
        uint64 createdAt;
        uint64 paidAt;
        InvoiceStatus status;
        euint64 amount;
        euint64 wht;
        euint64 net;
        bool solvencyCheckRequested;
        bool solvencyCertified;
        bool solvencyPassed;
        bool reservationActive;
        uint64 solvencyEpoch;
        ebool solvent;
    }

    mapping(bytes32 invoiceId => Invoice) private _invoices;
    mapping(bytes32 referenceHash => bytes32 invoiceId) private _invoiceByReference;

    event InvoiceCreated(
        bytes32 indexed invoiceId,
        bytes32 indexed referenceHash,
        address indexed vendor,
        uint16 whtBps,
        bytes32 amountHandle,
        bytes32 whtHandle,
        bytes32 netHandle,
        uint64 timestamp
    );
    event InvoicePaid(
        bytes32 indexed invoiceId,
        address indexed vendor,
        bytes32 netHandle,
        bytes32 whtHandle,
        bytes32 taxEscrowHandle,
        uint64 timestamp
    );
    event InvoiceCancelled(bytes32 indexed invoiceId, uint64 timestamp);
    event SolvencyCheckRequested(bytes32 indexed invoiceId, bytes32 solventHandle, uint64 epoch, uint64 timestamp);
    event SolvencyCertified(bytes32 indexed invoiceId, bool passed, uint64 epoch, uint64 timestamp);
    event BatchSettled(uint256 indexed count, uint64 timestamp);
    event VaultFunded(address indexed from, bytes32 amountHandle, uint64 timestamp);
    event TaxRemitted(
        address indexed recipient,
        bytes32 transferredHandle,
        bytes32 remainingEscrowHandle,
        uint64 timestamp
    );

    error ZeroToken();
    error InvoiceExists(bytes32 invoiceId);
    error ZeroVendor();
    error BpsTooHigh(uint16 bps);
    error InvoiceNotPayable();
    error InvoiceNotCancellable();
    error EmptyBatch();
    error BadBatchSize(uint256 count);
    error ZeroInvoiceId();
    error ZeroReferenceHash();
    error DuplicateReferenceHash(bytes32 referenceHash);
    error NotPaymentToken();
    error ZeroRecipient();
    error SolvencyNotPassed();
    error StaleSolvencyCertificate();
    error SolvencyAlreadyReserved();

    constructor(IERC7984 paymentToken_, address initialOwner) Ownable(initialOwner) {
        if (address(paymentToken_) == address(0)) revert ZeroToken();
        paymentToken = paymentToken_;

        _taxEscrow = FHE.asEuint64(0);
        FHE.allowThis(_taxEscrow);
        FHE.allow(_taxEscrow, initialOwner);
        _reservedGross = FHE.asEuint64(0);
        FHE.allowThis(_reservedGross);
        FHE.allow(_reservedGross, initialOwner);
    }

    // ---------------------------------------------------------------------
    // Emergency stop (owner only)
    // ---------------------------------------------------------------------

    /// @notice Pauses new invoices and payments. Cancelling an unpaid invoice stays open.
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Resumes new invoices and payments.
    function unpause() external onlyOwner {
        _unpause();
    }

    // ---------------------------------------------------------------------
    // ERC-7984 receiver hook — fund the vault with the confidential payment token
    // ---------------------------------------------------------------------

    /// @notice Accepts `paymentToken.confidentialTransferAndCall(vault, amount, proof, data)` deposits.
    function onConfidentialTransferReceived(
        address,
        address from,
        euint64 amount,
        bytes calldata
    ) external returns (ebool) {
        if (msg.sender != address(paymentToken)) revert NotPaymentToken();
        ebool accepted = FHE.asEbool(true);
        FHE.allowThis(accepted);
        FHE.allow(accepted, msg.sender);
        emit VaultFunded(from, FHE.toBytes32(amount), uint64(block.timestamp));
        return accepted;
    }

    // ---------------------------------------------------------------------
    // Invoice-to-pay lifecycle
    // ---------------------------------------------------------------------

    /**
     * @notice Registers a confidential supplier invoice with homomorphic withholding tax split.
     * @param invoiceId       Unique invoice identifier (chosen by the business client).
     * @param referenceHash   Salted commitment to off-chain invoice metadata.
     *                        Clients must not use an unsalted hash of the invoice
     *                        number/reference; the random salt stays off-chain.
     * @param vendor          Supplier wallet address receiving net settlement.
     * @param whtBps          Withholding tax rate in basis points (e.g. 500 = 5%).
     * @param encryptedAmount Encrypted gross invoice total.
     * @param inputProof      Zama FHEVM ZK proof for `encryptedAmount`.
     */
    function createInvoice(
        bytes32 invoiceId,
        bytes32 referenceHash,
        address vendor,
        uint16 whtBps,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external onlyOwner whenNotPaused {
        if (invoiceId == bytes32(0)) revert ZeroInvoiceId();
        if (_invoices[invoiceId].status != InvoiceStatus.NONE) revert InvoiceExists(invoiceId);
        if (referenceHash == bytes32(0)) revert ZeroReferenceHash();
        if (_invoiceByReference[referenceHash] != bytes32(0)) revert DuplicateReferenceHash(referenceHash);
        if (vendor == address(0)) revert ZeroVendor();
        if (whtBps > BPS_DENOMINATOR) revert BpsTooHigh(whtBps);

        _storeInvoice(invoiceId, referenceHash, vendor, whtBps, encryptedAmount, inputProof);
        _emitInvoiceCreated(invoiceId);
    }

    /**
     * @notice Requests public decryption of the 1-bit solvency check for an unpaid invoice.
     * @dev The encrypted check is `balance >= amount + reservedGross + taxEscrow`, computed in
     *      euint128 so the sum cannot wrap. It may be re-requested after a false certificate
     *      (e.g. after funding) or to supersede a pending certificate made stale by another
     *      reservation. The payment token grants this vault ACL on its own balance handle when
     *      it credits the vault; an unfunded vault's uninitialized handle is treated as zero.
     */
    function requestSolvencyCheck(bytes32 invoiceId) external onlyOwner {
        Invoice storage inv = _invoices[invoiceId];
        if (inv.status != InvoiceStatus.CREATED) revert InvoiceNotPayable();
        if (inv.reservationActive) revert SolvencyAlreadyReserved();

        euint128 required = FHE.add(FHE.add(FHE.asEuint128(inv.amount), _reservedGross), _taxEscrow);
        ebool ok = FHE.le(required, FHE.asEuint128(paymentToken.confidentialBalanceOf(address(this))));
        FHE.allowThis(ok);
        FHE.allow(ok, owner());
        FHE.makePubliclyDecryptable(ok);

        inv.solvencyCheckRequested = true;
        inv.solvencyCertified = false;
        inv.solvencyPassed = false;
        inv.solvencyEpoch = _solvencyEpoch;
        inv.solvent = ok;
        emit SolvencyCheckRequested(invoiceId, ebool.unwrap(ok), _solvencyEpoch, uint64(block.timestamp));
    }

    /**
     * @notice Verifies the KMS-signed solvency bit. A passing certificate atomically reserves
     *         the invoice gross amount and advances the epoch, invalidating every other pending
     *         certificate computed against the previous reservation total. Batch settlement
     *         therefore requires a reservation per invoice; their sum is the batch reservation.
     */
    function certifySolvency(bytes32 invoiceId, bool passed, bytes calldata decryptionProof) external onlyOwner {
        Invoice storage inv = _invoices[invoiceId];
        if (inv.status != InvoiceStatus.CREATED) revert InvoiceNotPayable();
        if (!inv.solvencyCheckRequested) revert SolvencyNotPassed();
        if (inv.solvencyCertified) revert SolvencyAlreadyReserved();
        if (inv.solvencyEpoch != _solvencyEpoch) revert StaleSolvencyCertificate();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(inv.solvent);
        FHE.checkSignatures(handles, abi.encode(passed), decryptionProof);

        inv.solvencyCertified = true;
        inv.solvencyPassed = passed;
        if (passed) {
            inv.reservationActive = true;
            _reservedGross = FHE.add(_reservedGross, inv.amount);
            FHE.allowThis(_reservedGross);
            FHE.allow(_reservedGross, owner());
            ++_solvencyEpoch;
        }
        emit SolvencyCertified(invoiceId, passed, inv.solvencyEpoch, uint64(block.timestamp));
    }

    /// @notice Settles a single approved invoice in the confidential payment token and books WHT into escrow.
    function payInvoice(bytes32 invoiceId) external onlyOwner whenNotPaused {
        _payInvoice(invoiceId);
    }

    /// @notice Settles up to MAX_BATCH_SIZE approved invoices in one transaction.
    function payInvoiceBatch(bytes32[] calldata invoiceIds) external onlyOwner whenNotPaused {
        uint256 len = invoiceIds.length;
        if (len == 0) revert EmptyBatch();
        if (len > MAX_BATCH_SIZE) revert BadBatchSize(len);
        for (uint256 i; i < len; ++i) {
            _payInvoice(invoiceIds[i]);
        }
        emit BatchSettled(len, uint64(block.timestamp));
    }

    /// @notice Cancels an unpaid invoice.
    function cancelInvoice(bytes32 invoiceId) external onlyOwner {
        Invoice storage inv = _invoices[invoiceId];
        if (inv.status != InvoiceStatus.CREATED) revert InvoiceNotCancellable();
        if (inv.reservationActive) {
            inv.reservationActive = false;
            _reservedGross = FHE.sub(_reservedGross, inv.amount);
            FHE.allowThis(_reservedGross);
            FHE.allow(_reservedGross, owner());
            ++_solvencyEpoch;
        }
        inv.status = InvoiceStatus.CANCELLED;
        emit InvoiceCancelled(invoiceId, uint64(block.timestamp));
    }

    /**
     * @notice Remits the full encrypted WHT escrow ledger to `recipient`.
     * @dev The ledger is reduced only by the actual transferred amount; if the
     *      vault balance is short ERC-7984 transfers zero and escrow remains.
     *      This does not segregate escrow from operating funds before remittance.
     */
    function remitTax(address recipient) external onlyOwner whenNotPaused {
        if (recipient == address(0)) revert ZeroRecipient();
        euint64 escrow = _taxEscrow;
        FHE.allowTransient(escrow, address(paymentToken));
        euint64 transferred = paymentToken.confidentialTransfer(recipient, escrow);
        _taxEscrow = FHE.sub(escrow, transferred);
        FHE.allowThis(_taxEscrow);
        FHE.allow(_taxEscrow, owner());
        emit TaxRemitted(
            recipient,
            FHE.toBytes32(transferred),
            FHE.toBytes32(_taxEscrow),
            uint64(block.timestamp)
        );
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function getInvoice(bytes32 invoiceId) external view returns (Invoice memory) {
        return _invoices[invoiceId];
    }

    /// @notice Returns the encrypted withholding-tax escrow balance handle.
    function getTaxEscrow() external view returns (euint64) {
        return _taxEscrow;
    }

    /// @notice Returns the encrypted solvency boolean handle for KMS public decryption.
    function solvent(bytes32 invoiceId) external view returns (ebool) {
        return _invoices[invoiceId].solvent;
    }

    /// @notice Returns the encrypted gross total reserved by certified unpaid invoices.
    function getReservedGross() external view returns (euint64) {
        return _reservedGross;
    }

    /// @notice Returns the current solvency/reservation epoch.
    function solvencyEpoch() external view returns (uint64) {
        return _solvencyEpoch;
    }

    // ---------------------------------------------------------------------
    // Internal helpers
    // ---------------------------------------------------------------------

    function _storeInvoice(
        bytes32 invoiceId,
        bytes32 referenceHash,
        address vendor,
        uint16 whtBps,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) internal {
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        euint64 wht = _taxOn(amount, whtBps);
        euint64 net = FHE.sub(amount, wht);

        FHE.allowThis(amount);
        FHE.allow(amount, owner());

        FHE.allowThis(wht);
        FHE.allow(wht, owner());

        FHE.allowThis(net);
        FHE.allow(net, owner());

        _invoiceByReference[referenceHash] = invoiceId;
        Invoice storage inv = _invoices[invoiceId];
        inv.id = invoiceId;
        inv.referenceHash = referenceHash;
        inv.vendor = vendor;
        inv.whtBps = whtBps;
        inv.createdAt = uint64(block.timestamp);
        inv.status = InvoiceStatus.CREATED;
        inv.amount = amount;
        inv.wht = wht;
        inv.net = net;
    }

    /// @dev Overflow-safe floor(amount * bps / 10_000) for the full euint64 range.
    function _taxOn(euint64 amount, uint16 bps) internal returns (euint64) {
        euint64 whole = FHE.div(amount, BPS_DENOMINATOR);
        euint64 remainder = FHE.rem(amount, BPS_DENOMINATOR);
        return FHE.add(
            FHE.mul(whole, uint64(bps)),
            FHE.div(FHE.mul(remainder, uint64(bps)), BPS_DENOMINATOR)
        );
    }

    function _emitInvoiceCreated(bytes32 invoiceId) internal {
        Invoice storage inv = _invoices[invoiceId];
        emit InvoiceCreated(
            invoiceId,
            inv.referenceHash,
            inv.vendor,
            inv.whtBps,
            FHE.toBytes32(inv.amount),
            FHE.toBytes32(inv.wht),
            FHE.toBytes32(inv.net),
            uint64(block.timestamp)
        );
    }

    function _payInvoice(bytes32 invoiceId) internal {
        Invoice storage inv = _invoices[invoiceId];
        if (inv.status != InvoiceStatus.CREATED) revert InvoiceNotPayable();
        if (!inv.solvencyCertified || !inv.solvencyPassed || !inv.reservationActive) {
            revert SolvencyNotPassed();
        }

        // Consume the reservation before paying: balance falls by net while WHT
        // escrow rises by wht, preserving balance >= reserved + escrow.
        inv.reservationActive = false;
        _reservedGross = FHE.sub(_reservedGross, inv.amount);
        FHE.allowThis(_reservedGross);
        FHE.allow(_reservedGross, owner());
        ++_solvencyEpoch;

        inv.status = InvoiceStatus.PAID;
        inv.paidAt = uint64(block.timestamp);

        // Staged ACL: the vendor receives decryption rights only on payment,
        // never while the invoice is merely created or if it is cancelled.
        FHE.allow(inv.amount, inv.vendor);
        FHE.allow(inv.wht, inv.vendor);
        FHE.allow(inv.net, inv.vendor);

        // Grant transient ACL access so the confidential payment token can homomorphically validate
        // `balance >= net` against the caller-created `net` handle during this tx.
        FHE.allowTransient(inv.net, address(paymentToken));
        paymentToken.confidentialTransfer(inv.vendor, inv.net);

        _taxEscrow = FHE.add(_taxEscrow, inv.wht);
        FHE.allowThis(_taxEscrow);
        FHE.allow(_taxEscrow, owner());

        emit InvoicePaid(
            invoiceId,
            inv.vendor,
            FHE.toBytes32(inv.net),
            FHE.toBytes32(inv.wht),
            FHE.toBytes32(_taxEscrow),
            uint64(block.timestamp)
        );
    }
}
