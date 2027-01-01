// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, euint128, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {IERC7984Receiver} from "@openzeppelin/confidential-contracts/interfaces/IERC7984Receiver.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title  VeyroPayrollVault
 * @notice Per-business confidential payroll vault on BNB Smart Chain (Zama FHEVM + ERC-7984).
 *         Deployed by {VeyroVaults} for one business wallet, which is the only owner.
 *
 *         - The owner drafts payroll runs with FHE-encrypted gross salaries.
 *         - Statutory withholding (PAYE) and net pay are computed homomorphically on-chain.
 *         - The owner certifies a public 1-bit "within budget" proof (KMS-signed) before payout.
 *         - Before execution, a public 1-bit solvency certificate proves the encrypted vault
 *           balance covers this run's gross total plus all active reservations and tax escrow.
 *           A passing certificate reserves the gross total, so concurrent runs cannot spend
 *           the same encrypted balance and ERC-7984 cannot silently transfer zero for a
 *           certified run (absent a non-conforming payment token).
 *         - On execution, encrypted net pay is transferred via the ERC-7984 payment token and withheld
 *           tax is accumulated in an encrypted statutory tax escrow ledger.
 *         - The owner may pause new runs and payouts in an emergency; pausing never blocks cancellation.
 *
 * @dev    Addresses, timestamps, run IDs and ciphertext handles are public; all monetary values
 *         are stored exclusively as FHE ciphertext handles (`euint64`).
 */
contract VeyroPayrollVault is Ownable, Pausable, ZamaMultiChainConfig, IERC7984Receiver {
    /// @notice Maximum number of payslips per encrypted batch (sized to testnet FHEVM HCU limits).
    uint256 public constant MAX_BATCH_SIZE = 12;

    /// @notice Basis-point denominator for tax rates (100% = 10,000 bps).
    uint64 public constant BPS_DENOMINATOR = 10_000;

    /// @notice Zama-registry-verified ERC-7984 confidential payment token managed by this vault
    ///         (e.g. cUSDCMock on BNB Smart Chain Testnet; official cUSDC / cUSDT on BSC Mainnet).
    IERC7984 public immutable paymentToken;

    /// @notice Encrypted statutory tax escrow balance held inside this vault.
    euint64 private _taxEscrow;

    /// @notice Encrypted per-cycle payroll budget cap set by the owner.
    euint64 private _budgetCap;

    /// @notice Encrypted gross total reserved by solvency-certified, unexecuted runs.
    euint64 private _reservedGross;

    /// @notice Monotonic epoch binding pending solvency certificates to reservation state.
    uint64 private _solvencyEpoch;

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
        bool solvencyCheckRequested;
        bool solvencyCertified;
        bool solvencyPassed;
        bool reservationActive;
        uint64 solvencyEpoch;
        ebool solvent;
        euint128 totalGross128;
    }

    mapping(bytes32 runId => PayrollRun) private _runs;
    mapping(bytes32 runId => Payslip[]) private _payslips;

    // ---------------------------------------------------------------------
    // Events (public metadata + ciphertext handles only — never cleartext amounts)
    // ---------------------------------------------------------------------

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
    event SolvencyCheckRequested(bytes32 indexed runId, bytes32 solventHandle, uint64 epoch, uint64 timestamp);
    event SolvencyCertified(bytes32 indexed runId, bool passed, uint64 epoch, uint64 timestamp);
    event RunExecuted(
        bytes32 indexed runId,
        uint256 indexed payslipCount,
        bytes32 totalNetHandle,
        bytes32 totalTaxHandle,
        bytes32 taxEscrowHandle,
        uint64 timestamp
    );
    event RunCancelled(bytes32 indexed runId, uint64 timestamp);
    event TaxRemitted(
        address indexed recipient,
        bytes32 transferredHandle,
        bytes32 remainingEscrowHandle,
        uint64 timestamp
    );

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------

    error ZeroToken();
    error NotPaymentToken();
    error RunExists(bytes32 runId);
    error BadBatchSize(uint256 count);
    error LengthMismatch();
    error BudgetCapNotSet();
    error BadStatus();
    error AlreadyRequested();
    error AlreadyCertified();
    error NotRequested();
    error BudgetNotPassed();
    error ZeroEmployee();
    error DuplicateEmployee(address employee);
    error ZeroRunId();
    error ZeroRecipient();
    error BpsTooHigh(uint16 bps);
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

    /// @notice Pauses new payroll runs and payouts. Requesting/certifying and cancelling stay open.
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Resumes new payroll runs and payouts.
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
    // Payroll configuration
    // ---------------------------------------------------------------------

    /// @notice Sets the encrypted per-cycle payroll budget cap.
    function setBudgetCap(externalEuint64 encryptedCap, bytes calldata inputProof) external onlyOwner {
        euint64 cap = FHE.fromExternal(encryptedCap, inputProof);
        FHE.allowThis(cap);
        FHE.allow(cap, owner());
        _budgetCap = cap;
        emit BudgetCapSet(owner(), FHE.toBytes32(cap), uint64(block.timestamp));
    }

    // ---------------------------------------------------------------------
    // Payroll lifecycle
    // ---------------------------------------------------------------------

    /**
     * @notice Creates an encrypted payroll run.
     * @param runId          Unique run identifier (chosen by the business client).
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
    ) external onlyOwner whenNotPaused returns (bytes32) {
        if (runId == bytes32(0)) revert ZeroRunId();
        if (_runs[runId].status != RunStatus.NONE) revert RunExists(runId);
        uint256 n = employees.length;
        if (n == 0 || n > MAX_BATCH_SIZE) revert BadBatchSize(n);
        if (encryptedGross.length != n || taxBps.length != n) revert LengthMismatch();
        if (!FHE.isInitialized(_budgetCap)) revert BudgetCapNotSet();
        for (uint256 i; i < n; ++i) {
            if (employees[i] == address(0)) revert ZeroEmployee();
            for (uint256 j = i + 1; j < n; ++j) {
                if (employees[i] == employees[j]) revert DuplicateEmployee(employees[i]);
            }
        }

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
        if (run.status != RunStatus.CREATED) revert BadStatus();
        if (run.budgetCheckRequested) revert AlreadyRequested();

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
        if (run.status != RunStatus.CREATED) revert BadStatus();
        if (!run.budgetCheckRequested) revert NotRequested();
        if (run.budgetCertified) revert AlreadyCertified();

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

    /**
     * @notice Requests public decryption of the 1-bit solvency check for a budget-certified run.
     * @dev The encrypted check is `balance >= totalGross + reservedGross + taxEscrow`, computed
     *      in euint128 so the sum cannot wrap. It may be re-requested after a false certificate
     *      (e.g. after funding) or to supersede a pending certificate made stale by another
     *      reservation. The payment token grants this vault ACL on its own balance handle when
     *      it credits the vault; an unfunded vault's uninitialized handle is treated as zero.
     */
    function requestSolvencyCheck(bytes32 runId) external onlyOwner {
        PayrollRun storage run = _runs[runId];
        if (run.status != RunStatus.CERTIFIED) revert BadStatus();
        if (run.reservationActive) revert SolvencyAlreadyReserved();

        euint128 required = FHE.add(
            FHE.add(run.totalGross128, _reservedGross),
            _taxEscrow
        );
        ebool ok = FHE.le(required, FHE.asEuint128(paymentToken.confidentialBalanceOf(address(this))));
        FHE.allowThis(ok);
        FHE.allow(ok, owner());
        FHE.makePubliclyDecryptable(ok);

        run.solvencyCheckRequested = true;
        run.solvencyCertified = false;
        run.solvencyPassed = false;
        run.solvencyEpoch = _solvencyEpoch;
        run.solvent = ok;
        emit SolvencyCheckRequested(runId, ebool.unwrap(ok), _solvencyEpoch, uint64(block.timestamp));
    }

    /**
     * @notice Verifies the KMS-signed solvency bit. A passing certificate atomically reserves
     *         the run's gross total and advances the epoch, invalidating every other pending
     *         certificate computed against the previous reservation total.
     */
    function certifySolvency(bytes32 runId, bool passed, bytes calldata decryptionProof) external onlyOwner {
        PayrollRun storage run = _runs[runId];
        if (run.status != RunStatus.CERTIFIED) revert BadStatus();
        if (!run.solvencyCheckRequested) revert NotRequested();
        if (run.solvencyCertified) revert AlreadyCertified();
        if (run.solvencyEpoch != _solvencyEpoch) revert StaleSolvencyCertificate();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(run.solvent);
        FHE.checkSignatures(handles, abi.encode(passed), decryptionProof);

        run.solvencyCertified = true;
        run.solvencyPassed = passed;
        if (passed) {
            // Passing implies totalGross128 <= balance <= type(uint64).max, so the
            // euint64 totalGross is exact (no wrap) and the reservation cannot overflow:
            // reservedGross + totalGross <= balance - taxEscrow.
            run.reservationActive = true;
            _reservedGross = FHE.add(_reservedGross, run.totalGross);
            FHE.allowThis(_reservedGross);
            FHE.allow(_reservedGross, owner());
            ++_solvencyEpoch;
        }
        emit SolvencyCertified(runId, passed, run.solvencyEpoch, uint64(block.timestamp));
    }

    /// @notice Executes a certified payroll run: transfers encrypted net pay and books the tax escrow.
    function executePayrollRun(bytes32 runId) external onlyOwner whenNotPaused {
        PayrollRun storage run = _runs[runId];
        if (run.status != RunStatus.CERTIFIED) revert BadStatus();
        if (!run.budgetCertified || !run.budgetPassed) revert BudgetNotPassed();
        if (!run.solvencyCertified || !run.solvencyPassed || !run.reservationActive) {
            revert SolvencyNotPassed();
        }

        // Consume the reservation before paying: balance falls by totalNet while
        // tax escrow rises by totalTax, preserving balance >= reserved + escrow.
        run.reservationActive = false;
        _reservedGross = FHE.sub(_reservedGross, run.totalGross);
        FHE.allowThis(_reservedGross);
        FHE.allow(_reservedGross, owner());
        ++_solvencyEpoch;

        run.status = RunStatus.EXECUTED;
        run.executedAt = uint64(block.timestamp);

        Payslip[] storage slips = _payslips[runId];
        uint256 n = slips.length;
        for (uint256 i; i < n; ++i) {
            // Staged ACL: the employee receives decryption rights only when the
            // run executes, never while it is merely drafted/certified/cancelled.
            FHE.allow(slips[i].gross, slips[i].employee);
            FHE.allow(slips[i].tax, slips[i].employee);
            FHE.allow(slips[i].net, slips[i].employee);
            // Grant transient ACL access so the confidential payment token can homomorphically validate
            // `balance >= net` against the caller-created `net` handle during this tx.
            FHE.allowTransient(slips[i].net, address(paymentToken));
            paymentToken.confidentialTransfer(slips[i].employee, slips[i].net);
        }

        _taxEscrow = FHE.add(_taxEscrow, run.totalTax);
        FHE.allowThis(_taxEscrow);
        FHE.allow(_taxEscrow, owner());

        emit RunExecuted(
            runId,
            run.payslipCount,
            FHE.toBytes32(run.totalNet),
            FHE.toBytes32(run.totalTax),
            FHE.toBytes32(_taxEscrow),
            uint64(block.timestamp)
        );
    }

    /// @notice Cancels a run that has not been executed.
    function cancelRun(bytes32 runId) external onlyOwner {
        PayrollRun storage run = _runs[runId];
        if (run.status != RunStatus.CREATED && run.status != RunStatus.CERTIFIED) revert BadStatus();
        if (run.reservationActive) {
            run.reservationActive = false;
            _reservedGross = FHE.sub(_reservedGross, run.totalGross);
            FHE.allowThis(_reservedGross);
            FHE.allow(_reservedGross, owner());
            ++_solvencyEpoch;
        }
        run.status = RunStatus.CANCELLED;
        emit RunCancelled(runId, uint64(block.timestamp));
    }

    /**
     * @notice Remits the full encrypted tax escrow ledger to `recipient`.
     * @dev ERC-7984 is all-or-zero when the vault balance is short. The ledger is
     *      reduced only by the actual transferred amount, so a failed/short
     *      remittance leaves the escrow intact instead of falsely clearing it.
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

    /// @notice Returns the encrypted budget cap handle (zero when never set).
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

    /// @notice Returns the encrypted solvency boolean handle for KMS public decryption.
    function solvent(bytes32 runId) external view returns (ebool) {
        return _runs[runId].solvent;
    }

    /// @notice Returns the encrypted gross total reserved by certified unexecuted runs.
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
        if (employee == address(0)) revert ZeroEmployee();
        if (bps > BPS_DENOMINATOR) revert BpsTooHigh(bps);

        euint64 gross = FHE.fromExternal(encryptedGross, inputProof);
        euint64 tax = _taxOn(gross, bps);
        euint64 net = FHE.sub(gross, tax);

        FHE.allowThis(gross);
        FHE.allow(gross, owner());

        FHE.allowThis(tax);
        FHE.allow(tax, owner());

        FHE.allowThis(net);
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
        run.totalGross128 = FHE.add(run.totalGross128, gross);
        run.totalTax = FHE.add(run.totalTax, tax);
        run.totalNet = FHE.add(run.totalNet, net);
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

    function _finalizeRunBudget(bytes32 runId) internal {
        PayrollRun storage run = _runs[runId];

        FHE.allowThis(run.totalGross);
        FHE.allow(run.totalGross, owner());
        FHE.allowThis(run.totalGross128);
        FHE.allow(run.totalGross128, owner());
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
}
