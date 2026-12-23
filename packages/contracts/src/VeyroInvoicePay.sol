// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {VeyroComplianceACL} from "./VeyroComplianceACL.sol";

/**
 * @title  VeyroInvoicePay
 * @notice Per-organization confidential B2B Accounts Payable vault on BNB Smart Chain.
 *
 *         - AP / finance operators register encrypted vendor invoices (amount + WHT computed homomorphically).
 *         - The owner (CFO / approver) settles single invoices or atomic batches in the confidential payment token.
 *         - Withheld tax (WHT) accrues in an encrypted tax escrow ledger visible to approved auditors.
 *         - Paid invoices expose a public on-chain settlement proof (invoice ID + tx hash) while hiding amounts.
 *         - Vendors can grant time-boxed selective disclosure of a settled invoice to lenders / auditors.
 */
contract VeyroInvoicePay is Ownable, ZamaMultiChainConfig {
    /// @notice Basis-point denominator for withholding tax (100% = 10,000 bps).
    uint64 public constant BPS_DENOMINATOR = 10_000;

    /// @notice Maximum lifetime of a vendor-granted selective disclosure.
    uint64 public constant MAX_DISCLOSURE_DURATION = 365 days;

    /// @notice Zama-registry-verified ERC-7984 confidential payment token used for settlement
    ///         (e.g. cUSDCMock on BNB Smart Chain Testnet; official cUSDC / cUSDT on BSC Mainnet).
    IERC7984 public immutable paymentToken;

    /// @notice Shared auditor registry.
    VeyroComplianceACL public immutable compliance;

    /// @notice Encrypted withholding-tax escrow balance held inside this contract.
    euint64 private _taxEscrow;

    /// @notice AP "maker" operators allowed to register invoices (owner is always allowed).
    mapping(address operator => bool allowed) private _operators;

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
    }

    struct DisclosureGrant {
        bytes32 id;
        bytes32 invoiceId;
        address grantor;
        address viewer;
        uint64 createdAt;
        uint64 expiresAt;
        bool revoked;
    }

    mapping(bytes32 invoiceId => Invoice) private _invoices;
    mapping(bytes32 grantId => DisclosureGrant) private _grants;

    event OperatorUpdated(address indexed operator, bool allowed);
    event AuditorUpdated(address indexed auditor, bool approved, uint64 timestamp);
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
    event BatchSettled(uint256 indexed count, uint64 timestamp);
    event AuditorAccessGranted(bytes32 indexed invoiceId, address indexed auditor, uint64 timestamp);
    event DisclosureGranted(
        bytes32 indexed grantId,
        bytes32 indexed invoiceId,
        address indexed grantor,
        address viewer,
        uint64 expiresAt,
        uint64 timestamp
    );
    event DisclosureRevoked(bytes32 indexed grantId, uint64 timestamp);

    modifier onlyOperator() {
        require(msg.sender == owner() || _operators[msg.sender], "Veyro: not operator");
        _;
    }

    constructor(IERC7984 paymentToken_, VeyroComplianceACL compliance_, address initialOwner) Ownable(initialOwner) {
        require(address(paymentToken_) != address(0), "Veyro: zero token");
        require(address(compliance_) != address(0), "Veyro: zero compliance");
        paymentToken = paymentToken_;
        compliance = compliance_;

        _taxEscrow = FHE.asEuint64(0);
        FHE.allowThis(_taxEscrow);
        FHE.allow(_taxEscrow, initialOwner);
    }

    // ---------------------------------------------------------------------
    // Access control & compliance configuration
    // ---------------------------------------------------------------------

    function setOperator(address operator, bool allowed) external onlyOwner {
        require(operator != address(0), "Veyro: zero operator");
        _operators[operator] = allowed;
        emit OperatorUpdated(operator, allowed);
    }

    function isOperator(address account) external view returns (bool) {
        return account == owner() || _operators[account];
    }

    function setAuditor(address auditor, bool approved) external onlyOwner {
        compliance.setAuditor(address(this), auditor, approved);
        emit AuditorUpdated(auditor, approved, uint64(block.timestamp));
    }

    // ---------------------------------------------------------------------
    // Invoice-to-pay lifecycle
    // ---------------------------------------------------------------------

    /**
     * @notice Registers a confidential vendor invoice with homomorphic withholding tax split.
     * @param invoiceId       Unique invoice identifier (e.g. keccak256 of off-chain invoice number).
     * @param referenceHash   Commitment to off-chain invoice metadata (PO number, E2EE attachment hash).
     * @param vendor          Vendor wallet address receiving net settlement.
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
    ) external onlyOperator {
        require(_invoices[invoiceId].status == InvoiceStatus.NONE, "Veyro: invoice exists");
        require(vendor != address(0), "Veyro: zero vendor");
        require(whtBps <= BPS_DENOMINATOR, "Veyro: bps too high");

        _storeInvoice(invoiceId, referenceHash, vendor, whtBps, encryptedAmount, inputProof);
        _emitInvoiceCreated(invoiceId);
    }

    /// @notice Settles a single approved invoice in the confidential payment token and books WHT into escrow.
    function payInvoice(bytes32 invoiceId) external onlyOwner {
        _payInvoice(invoiceId);
    }

    /// @notice Settles multiple approved invoices atomically in one transaction.
    function payInvoiceBatch(bytes32[] calldata invoiceIds) external onlyOwner {
        uint256 len = invoiceIds.length;
        require(len > 0, "Veyro: empty batch");
        for (uint256 i; i < len; ++i) {
            _payInvoice(invoiceIds[i]);
        }
        emit BatchSettled(len, uint64(block.timestamp));
    }

    /// @notice Cancels an unpaid invoice.
    function cancelInvoice(bytes32 invoiceId) external onlyOwner {
        Invoice storage inv = _invoices[invoiceId];
        require(inv.status == InvoiceStatus.CREATED, "Veyro: cannot cancel");
        inv.status = InvoiceStatus.CANCELLED;
        emit InvoiceCancelled(invoiceId, uint64(block.timestamp));
    }

    // ---------------------------------------------------------------------
    // Auditor access & vendor selective disclosure
    // ---------------------------------------------------------------------

    /// @notice Grants an approved auditor ACL decryption rights over an invoice and the tax escrow.
    function grantAuditorAccess(bytes32 invoiceId, address auditor) external onlyOwner {
        require(compliance.isAuditor(address(this), auditor), "Veyro: not approved auditor");
        Invoice storage inv = _invoices[invoiceId];
        require(inv.status != InvoiceStatus.NONE, "Veyro: no invoice");

        FHE.allow(inv.amount, auditor);
        FHE.allow(inv.wht, auditor);
        FHE.allow(inv.net, auditor);
        FHE.allow(_taxEscrow, auditor);

        emit AuditorAccessGranted(invoiceId, auditor, uint64(block.timestamp));
    }

    /**
     * @notice Vendor grants a third party (lender, tax authority, factor) access to a settled invoice.
     * @dev    Only the invoice vendor may call. Consumers must check `isDisclosureValid(grantId)`.
     */
    function grantInvoiceDisclosure(
        bytes32 invoiceId,
        address viewer,
        uint64 expiresAt
    ) external returns (bytes32 grantId) {
        require(viewer != address(0), "Veyro: zero viewer");
        require(viewer != msg.sender, "Veyro: self viewer");

        Invoice storage inv = _invoices[invoiceId];
        require(inv.status == InvoiceStatus.PAID, "Veyro: invoice not paid");
        require(msg.sender == inv.vendor, "Veyro: not vendor");
        require(expiresAt > block.timestamp, "Veyro: expiry in past");
        require(expiresAt <= block.timestamp + MAX_DISCLOSURE_DURATION, "Veyro: expiry too far");

        grantId = keccak256(abi.encode(invoiceId, msg.sender, viewer, expiresAt, block.timestamp));
        require(_grants[grantId].id == bytes32(0), "Veyro: grant exists");

        _grants[grantId] = DisclosureGrant({
            id: grantId,
            invoiceId: invoiceId,
            grantor: msg.sender,
            viewer: viewer,
            createdAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            revoked: false
        });

        FHE.allow(inv.amount, viewer);
        FHE.allow(inv.wht, viewer);
        FHE.allow(inv.net, viewer);

        emit DisclosureGranted(
            grantId,
            invoiceId,
            msg.sender,
            viewer,
            expiresAt,
            uint64(block.timestamp)
        );
    }

    /// @notice Revokes an invoice disclosure grant. Only the vendor (grantor) may revoke.
    function revokeInvoiceDisclosure(bytes32 grantId) external {
        DisclosureGrant storage g = _grants[grantId];
        require(g.id != bytes32(0), "Veyro: no grant");
        require(g.grantor == msg.sender, "Veyro: not grantor");
        require(!g.revoked, "Veyro: already revoked");
        g.revoked = true;
        emit DisclosureRevoked(grantId, uint64(block.timestamp));
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function getInvoice(bytes32 invoiceId) external view returns (Invoice memory) {
        return _invoices[invoiceId];
    }

    function getTaxEscrow() external view returns (euint64) {
        return _taxEscrow;
    }

    function getDisclosureGrant(bytes32 grantId) external view returns (DisclosureGrant memory) {
        return _grants[grantId];
    }

    function isDisclosureValid(bytes32 grantId) public view returns (bool) {
        DisclosureGrant storage g = _grants[grantId];
        return g.id != bytes32(0) && !g.revoked && block.timestamp <= g.expiresAt;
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
        euint64 wht = FHE.div(FHE.mul(amount, uint64(whtBps)), BPS_DENOMINATOR);
        euint64 net = FHE.sub(amount, wht);

        FHE.allowThis(amount);
        FHE.allow(amount, owner());
        FHE.allow(amount, vendor);

        FHE.allowThis(wht);
        FHE.allow(wht, owner());
        FHE.allow(wht, vendor);

        FHE.allowThis(net);
        FHE.allow(net, owner());
        FHE.allow(net, vendor);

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
        require(inv.status == InvoiceStatus.CREATED, "Veyro: invoice not payable");

        inv.status = InvoiceStatus.PAID;
        inv.paidAt = uint64(block.timestamp);

        // Grant transient ACL access so the confidential payment token can homomorphically validate
        // `balance >= net` against the caller-created `net` handle during this tx.
        FHE.allowTransient(inv.net, address(paymentToken));
        paymentToken.confidentialTransfer(inv.vendor, inv.net);

        _taxEscrow = FHE.add(_taxEscrow, inv.wht);
        FHE.allowThis(_taxEscrow);
        FHE.allow(_taxEscrow, owner());
        _propagateEscrowToAuditors();

        _emitInvoicePaid(invoiceId);
    }

    function _emitInvoicePaid(bytes32 invoiceId) internal {
        Invoice storage inv = _invoices[invoiceId];
        emit InvoicePaid(
            invoiceId,
            inv.vendor,
            FHE.toBytes32(inv.net),
            FHE.toBytes32(inv.wht),
            FHE.toBytes32(_taxEscrow),
            uint64(block.timestamp)
        );
    }

    function _propagateEscrowToAuditors() internal {
        address[] memory auditors = compliance.getAuditors(address(this));
        uint256 len = auditors.length;
        for (uint256 i; i < len; ++i) {
            if (compliance.isAuditor(address(this), auditors[i])) {
                FHE.allow(_taxEscrow, auditors[i]);
            }
        }
    }
}
