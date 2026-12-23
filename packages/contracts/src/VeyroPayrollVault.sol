// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {VeyroComplianceACL} from "./VeyroComplianceACL.sol";

/**
 * @title  VeyroPayrollVault
 * @notice Per-organization confidential payroll vault on BNB Smart Chain (Zama FHEVM + ERC-7984).
 *
 *         - Employer/HR (operator) drafts payroll runs with FHE-encrypted gross salaries.
 *         - Statutory withholding (PAYE / WHT) and net pay are computed HOMOMORPHICALLY on-chain.
 *         - The CFO (owner) certifies a public 1-bit "within budget" proof (KMS-signed) before payout.
 *         - On execution, encrypted net pay is transferred via the ERC-7984 payment token and withheld tax is
 *           accumulated in an encrypted Statutory Tax Escrow ledger.
 *         - Approved auditors ("Observers") receive ACL permissions to decrypt runs / payslips / escrow.
 *         - Employees can grant time-boxed selective disclosure of their own payslip to third parties.
 *
 * @dev    Addresses, timestamps, run IDs and ciphertext handles are public; all monetary values
 *         are stored exclusively as FHE ciphertext handles (`euint64`).
 */
contract VeyroPayrollVault is Ownable, ZamaMultiChainConfig, IERC7984Receiver {
    /// @notice Maximum number of payslips per encrypted batch (sized to testnet FHEVM HCU limits).
    uint256 public constant MAX_BATCH_SIZE = 12;

    /// @notice Basis-point denominator for tax rates (100% = 10,000 bps).
    uint64 public constant BPS_DENOMINATOR = 10_000;

    /// @notice Maximum lifetime of an employee-granted selective disclosure.
    uint64 public constant MAX_DISCLOSURE_DURATION = 365 days;

    /// @notice Zama-registry-verified ERC-7984 confidential payment token managed by this vault
    ///         (e.g. cUSDCMock on BNB Smart Chain Testnet; official cUSDC / cUSDT on BSC Mainnet).
    IERC7984 public immutable paymentToken;

    /// @notice Shared auditor registry.
    VeyroComplianceACL public immutable compliance;

    /// @notice Encrypted statutory tax escrow balance held inside this vault.
    euint64 private _taxEscrow;

    /// @notice Encrypted per-cycle payroll budget cap set by the owner.
    euint64 private _budgetCap;

    /// @notice HR / AP "maker" operators allowed to create runs (owner is always allowed).
    mapping(address operator => bool allowed) private _operators;

    enum RunStatus {
        NONE,
        CREATED,
        CERTIFIED,
        EXECUTED,
        CANCELLED
    }

    struct Payslip {
        address employee;
        uint16 taxBps;
        euint64 gross;
        euint64 tax;
        euint64 net;
    }

    struct PayrollRun {
        bytes32 id;
        address creator;
        string label;
        uint64 createdAt;
        uint64 executedAt;
        RunStatus status;
        bool budgetCheckRequested;
        bool budgetCertified;
        bool budgetPassed;
        uint256 payslipCount;
        euint64 totalGross;
        euint64 totalTax;
        euint64 totalNet;
        ebool withinBudget;
    }

    struct DisclosureGrant {
        bytes32 id;
        bytes32 runId;
        uint256 payslipIndex;
        address grantor;
        address viewer;
        uint64 createdAt;
        uint64 expiresAt;
        bool revoked;
    }

    mapping(bytes32 runId => PayrollRun) private _runs;
    mapping(bytes32 runId => Payslip[]) private _payslips;
    mapping(bytes32 grantId => DisclosureGrant) private _grants;

    // ---------------------------------------------------------------------
    // Events (public metadata + ciphertext handles only — never cleartext amounts)
    // ---------------------------------------------------------------------

    event OperatorUpdated(address indexed operator, bool allowed);
    event BudgetCapSet(address indexed setter, bytes32 budgetCapHandle, uint64 timestamp);
    event VaultFunded(address indexed from, bytes32 amountHandle, uint64 timestamp);
    event RunCreated(
        bytes32 indexed runId,
        address indexed creator,
        uint256 indexed payslipCount,
        string label,
        bytes32 totalGrossHandle,
        bytes32 totalTaxHandle,
        bytes32 totalNetHandle,
        bytes32 withinBudgetHandle,
        uint64 timestamp
    );
    event BudgetCheckRequested(bytes32 indexed runId, bytes32 withinBudgetHandle, uint64 timestamp);
    event BudgetCertified(bytes32 indexed runId, bool passed, uint64 timestamp);
    event RunExecuted(
        bytes32 indexed runId,
        uint256 indexed payslipCount,
        bytes32 totalNetHandle,
        bytes32 totalTaxHandle,
        bytes32 taxEscrowHandle,
        uint64 timestamp
    );
    event RunCancelled(bytes32 indexed runId, uint64 timestamp);
    event AuditorUpdated(address indexed auditor, bool approved, uint64 timestamp);
    event AuditorAccessGranted(bytes32 indexed runId, address indexed auditor, uint64 timestamp);
    event DisclosureGranted(
        bytes32 indexed grantId,
        bytes32 indexed runId,
        address indexed grantor,
        uint256 payslipIndex,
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
    // ERC-7984 receiver hook — fund the vault with the confidential payment token
    // ---------------------------------------------------------------------

    /// @notice Accepts `paymentToken.confidentialTransferAndCall(vault, amount, proof, data)` deposits.
    function onConfidentialTransferReceived(
        address,
        address from,
        euint64 amount,
        bytes calldata
    ) external returns (ebool) {
        require(msg.sender == address(paymentToken), "Veyro: only payment token");
        ebool accepted = FHE.asEbool(true);
        FHE.allowThis(accepted);
        FHE.allow(accepted, msg.sender);
        emit VaultFunded(from, FHE.toBytes32(amount), uint64(block.timestamp));
        return accepted;
    }

    // ---------------------------------------------------------------------
    // Access control & compliance configuration
    // ---------------------------------------------------------------------

    /// @notice Allows or revokes a "maker" operator (HR / AP admin) to draft runs.
    function setOperator(address operator, bool allowed) external onlyOwner {
        require(operator != address(0), "Veyro: zero operator");
        _operators[operator] = allowed;
        emit OperatorUpdated(operator, allowed);
    }

    /// @notice Returns true if `account` may draft runs.
    function isOperator(address account) external view returns (bool) {
        return account == owner() || _operators[account];
    }

    /// @notice Sets the encrypted per-cycle payroll budget cap.
    function setBudgetCap(externalEuint64 encryptedCap, bytes calldata inputProof) external onlyOwner {
        euint64 cap = FHE.fromExternal(encryptedCap, inputProof);
        FHE.allowThis(cap);
        FHE.allow(cap, owner());
        _budgetCap = cap;
        emit BudgetCapSet(owner(), FHE.toBytes32(cap), uint64(block.timestamp));
    }

    /// @notice Approves or revokes an auditor in the shared compliance registry.
    function setAuditor(address auditor, bool approved) external onlyOwner {
        compliance.setAuditor(address(this), auditor, approved);
        emit AuditorUpdated(auditor, approved, uint64(block.timestamp));
    }

    // ---------------------------------------------------------------------
    // Payroll lifecycle
    // ---------------------------------------------------------------------

    /**
     * @notice Creates an encrypted payroll run.
     * @param runId          Unique run identifier (e.g. keccak256 of orgId + period).
     * @param label          Human-readable label (e.g. "December 2026 Payroll").
     * @param employees      Recipient wallet addresses (public).
     * @param encryptedGross Encrypted gross salaries, one per employee, sharing `inputProof`.
     * @param taxBps         Plaintext statutory withholding rate per employee in basis points.
     * @param inputProof     Zama FHEVM ZK proof covering every encrypted input in this batch.
     */
    function createPayrollRun(
        bytes32 runId,
        string calldata label,
        address[] calldata employees,
        externalEuint64[] calldata encryptedGross,
        uint16[] calldata taxBps,
        bytes calldata inputProof
    ) external onlyOperator returns (bytes32) {
        require(_runs[runId].status == RunStatus.NONE, "Veyro: run exists");
        uint256 n = employees.length;
        require(n > 0 && n <= MAX_BATCH_SIZE, "Veyro: bad batch size");
        require(encryptedGross.length == n && taxBps.length == n, "Veyro: length mismatch");
        require(FHE.isInitialized(_budgetCap), "Veyro: budget cap not set");

        _initRun(runId, label, n);
        _importPayslips(runId, employees, encryptedGross, taxBps, inputProof);
        _finalizeRunBudget(runId);
        _emitRunCreated(runId);

        return runId;
    }

    /**
     * @notice Requests KMS public decryption of the single `withinBudget` boolean bit.
     * @dev    Off-chain clients read the emitted handle, call Zama public decryption, then submit
     *         the cleartext bool + decryption proof to `certifyBudget`.
     */
    function requestBudgetCheck(bytes32 runId) external onlyOwner {
        PayrollRun storage run = _runs[runId];
        require(run.status == RunStatus.CREATED, "Veyro: bad status");
        require(!run.budgetCheckRequested, "Veyro: already requested");
        require(FHE.isInitialized(run.withinBudget), "Veyro: no budget check");

        run.budgetCheckRequested = true;
        FHE.makePubliclyDecryptable(run.withinBudget);
        emit BudgetCheckRequested(runId, ebool.unwrap(run.withinBudget), uint64(block.timestamp));
    }

    /**
     * @notice Verifies the KMS-signed public decryption of `withinBudget` and certifies the run.
     * @param passed          Cleartext boolean returned by Zama public decryption.
     * @param decryptionProof KMS signatures returned alongside the cleartext.
     */
    function certifyBudget(bytes32 runId, bool passed, bytes calldata decryptionProof) external onlyOwner {
        PayrollRun storage run = _runs[runId];
        require(run.status == RunStatus.CREATED, "Veyro: bad status");
        require(run.budgetCheckRequested, "Veyro: not requested");
        require(!run.budgetCertified, "Veyro: already certified");

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(run.withinBudget);
        FHE.checkSignatures(handles, abi.encode(passed), decryptionProof);

        run.budgetCertified = true;
        run.budgetPassed = passed;
        if (passed) {
            run.status = RunStatus.CERTIFIED;
        }

        emit BudgetCertified(runId, passed, uint64(block.timestamp));
    }

    /// @notice Executes a certified payroll run: transfers encrypted net pay and books the tax escrow.
    function executePayrollRun(bytes32 runId) external onlyOwner {
        PayrollRun storage run = _runs[runId];
        require(run.status == RunStatus.CERTIFIED, "Veyro: not certified");
        require(run.budgetCertified && run.budgetPassed, "Veyro: budget not passed");

        run.status = RunStatus.EXECUTED;
        run.executedAt = uint64(block.timestamp);

        Payslip[] storage slips = _payslips[runId];
        uint256 n = slips.length;
        for (uint256 i; i < n; ++i) {
            // Grant transient ACL access so the confidential payment token can homomorphically validate
            // `balance >= net` against the caller-created `net` handle during this tx.
            FHE.allowTransient(slips[i].net, address(paymentToken));
            paymentToken.confidentialTransfer(slips[i].employee, slips[i].net);
        }

        _taxEscrow = FHE.add(_taxEscrow, run.totalTax);
        FHE.allowThis(_taxEscrow);
        FHE.allow(_taxEscrow, owner());
        _propagateEscrowToAuditors();

        _emitRunExecuted(runId);
    }

    /// @notice Cancels a run that has not been executed.
    function cancelRun(bytes32 runId) external onlyOwner {
        PayrollRun storage run = _runs[runId];
        require(run.status == RunStatus.CREATED || run.status == RunStatus.CERTIFIED, "Veyro: cannot cancel");
        run.status = RunStatus.CANCELLED;
        emit RunCancelled(runId, uint64(block.timestamp));
    }

    // ---------------------------------------------------------------------
    // Auditor access & employee selective disclosure
    // ---------------------------------------------------------------------

    /// @notice Grants an approved auditor ACL decryption rights over a run, its payslips, and tax escrow.
    function grantAuditorAccess(bytes32 runId, address auditor) external onlyOwner {
        require(compliance.isAuditor(address(this), auditor), "Veyro: not approved auditor");
        PayrollRun storage run = _runs[runId];
        require(run.status != RunStatus.NONE, "Veyro: no run");

        FHE.allow(run.totalGross, auditor);
        FHE.allow(run.totalTax, auditor);
        FHE.allow(run.totalNet, auditor);
        FHE.allow(_taxEscrow, auditor);

        Payslip[] storage slips = _payslips[runId];
        uint256 n = slips.length;
        for (uint256 i; i < n; ++i) {
            FHE.allow(slips[i].gross, auditor);
            FHE.allow(slips[i].tax, auditor);
            FHE.allow(slips[i].net, auditor);
        }

        emit AuditorAccessGranted(runId, auditor, uint64(block.timestamp));
    }

    /**
     * @notice Employee grants a third party (landlord, lender, bank) access to their own payslip.
     * @dev    Only the payslip's employee may call. The grant registry enforces expiry and revocation;
     *         consumers must check `isDisclosureValid(grantId)` before trusting a disclosure.
     */
    function grantPayslipDisclosure(
        bytes32 runId,
        uint256 payslipIndex,
        address viewer,
        uint64 expiresAt
    ) external returns (bytes32 grantId) {
        require(viewer != address(0), "Veyro: zero viewer");
        require(viewer != msg.sender, "Veyro: self viewer");

        PayrollRun storage run = _runs[runId];
        require(run.status == RunStatus.EXECUTED, "Veyro: run not executed");

        Payslip[] storage slips = _payslips[runId];
        require(payslipIndex < slips.length, "Veyro: bad index");
        Payslip storage p = slips[payslipIndex];
        require(msg.sender == p.employee, "Veyro: not employee");

        require(expiresAt > block.timestamp, "Veyro: expiry in past");
        require(expiresAt <= block.timestamp + MAX_DISCLOSURE_DURATION, "Veyro: expiry too far");

        grantId = keccak256(abi.encode(runId, payslipIndex, msg.sender, viewer, expiresAt, block.timestamp));
        require(_grants[grantId].id == bytes32(0), "Veyro: grant exists");

        _grants[grantId] = DisclosureGrant({
            id: grantId,
            runId: runId,
            payslipIndex: payslipIndex,
            grantor: msg.sender,
            viewer: viewer,
            createdAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            revoked: false
        });

        FHE.allow(p.gross, viewer);
        FHE.allow(p.tax, viewer);
        FHE.allow(p.net, viewer);

        emit DisclosureGranted(
            grantId,
            runId,
            msg.sender,
            payslipIndex,
            viewer,
            expiresAt,
            uint64(block.timestamp)
        );
    }

    /// @notice Revokes a disclosure grant. Only the grantor (employee) may revoke.
    function revokeDisclosure(bytes32 grantId) external {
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

    function getRun(bytes32 runId) external view returns (PayrollRun memory) {
        return _runs[runId];
    }

    function getPayslip(bytes32 runId, uint256 index) external view returns (Payslip memory) {
        return _payslips[runId][index];
    }

    function getPayslips(bytes32 runId) external view returns (Payslip[] memory) {
        return _payslips[runId];
    }

    function getPayslipCount(bytes32 runId) external view returns (uint256) {
        return _payslips[runId].length;
    }

    /// @notice Returns the encrypted budget cap handle.
    function getBudgetCap() external view returns (euint64) {
        return _budgetCap;
    }

    /// @notice Returns the encrypted statutory tax escrow balance handle.
    function getTaxEscrow() external view returns (euint64) {
        return _taxEscrow;
    }

    /// @notice Returns the encrypted `withinBudget` boolean handle for KMS public decryption.
    function withinBudget(bytes32 runId) external view returns (ebool) {
        return _runs[runId].withinBudget;
    }

    function getDisclosureGrant(bytes32 grantId) external view returns (DisclosureGrant memory) {
        return _grants[grantId];
    }

    /// @notice Returns true while the grant is unrevoked and within its validity window.
    function isDisclosureValid(bytes32 grantId) public view returns (bool) {
        DisclosureGrant storage g = _grants[grantId];
        return g.id != bytes32(0) && !g.revoked && block.timestamp <= g.expiresAt;
    }

    // ---------------------------------------------------------------------
    // Internal helpers
    // ---------------------------------------------------------------------

    function _initRun(bytes32 runId, string calldata label, uint256 n) internal {
        PayrollRun storage run = _runs[runId];
        run.id = runId;
        run.creator = msg.sender;
        run.label = label;
        run.createdAt = uint64(block.timestamp);
        run.status = RunStatus.CREATED;
        run.payslipCount = n;
    }

    function _importPayslips(
        bytes32 runId,
        address[] calldata employees,
        externalEuint64[] calldata encryptedGross,
        uint16[] calldata taxBps,
        bytes calldata inputProof
    ) internal {
        for (uint256 i; i < employees.length; ++i) {
            _importOnePayslip(runId, employees[i], encryptedGross[i], taxBps[i], inputProof);
        }
    }

    function _importOnePayslip(
        bytes32 runId,
        address employee,
        externalEuint64 encryptedGross,
        uint16 bps,
        bytes calldata inputProof
    ) internal {
        require(employee != address(0), "Veyro: zero employee");
        require(bps <= BPS_DENOMINATOR, "Veyro: bps too high");

        euint64 gross = FHE.fromExternal(encryptedGross, inputProof);
        euint64 tax = FHE.div(FHE.mul(gross, uint64(bps)), BPS_DENOMINATOR);
        euint64 net = FHE.sub(gross, tax);

        FHE.allowThis(gross);
        FHE.allow(gross, employee);
        FHE.allow(gross, owner());

        FHE.allowThis(tax);
        FHE.allow(tax, employee);
        FHE.allow(tax, owner());

        FHE.allowThis(net);
        FHE.allow(net, employee);
        FHE.allow(net, owner());

        _payslips[runId].push(
            Payslip({
                employee: employee,
                taxBps: bps,
                gross: gross,
                tax: tax,
                net: net
            })
        );

        PayrollRun storage run = _runs[runId];
        run.totalGross = FHE.add(run.totalGross, gross);
        run.totalTax = FHE.add(run.totalTax, tax);
        run.totalNet = FHE.add(run.totalNet, net);
    }

    function _finalizeRunBudget(bytes32 runId) internal {
        PayrollRun storage run = _runs[runId];

        FHE.allowThis(run.totalGross);
        FHE.allow(run.totalGross, owner());
        FHE.allowThis(run.totalTax);
        FHE.allow(run.totalTax, owner());
        FHE.allowThis(run.totalNet);
        FHE.allow(run.totalNet, owner());

        ebool ok = FHE.le(run.totalGross, _budgetCap);
        FHE.allowThis(ok);
        FHE.allow(ok, owner());
        run.withinBudget = ok;
    }

    function _emitRunCreated(bytes32 runId) internal {
        PayrollRun storage run = _runs[runId];
        emit RunCreated(
            runId,
            run.creator,
            run.payslipCount,
            run.label,
            FHE.toBytes32(run.totalGross),
            FHE.toBytes32(run.totalTax),
            FHE.toBytes32(run.totalNet),
            FHE.toBytes32(run.withinBudget),
            uint64(block.timestamp)
        );
    }

    function _emitRunExecuted(bytes32 runId) internal {
        PayrollRun storage run = _runs[runId];
        emit RunExecuted(
            runId,
            run.payslipCount,
            FHE.toBytes32(run.totalNet),
            FHE.toBytes32(run.totalTax),
            FHE.toBytes32(_taxEscrow),
            uint64(block.timestamp)
        );
    }

    /// @dev Re-applies the (rotated) tax escrow handle ACL to every approved auditor.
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
