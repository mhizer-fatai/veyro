-- ============================================================================
-- 002_relayer.sql — Veyro Gas Station (tBNB drip) + Meta-Tx relayer ledger
-- ============================================================================
-- The relayer wallet ONLY holds testnet tBNB for gas sponsorship. It never
-- holds cUSDC or user funds. Every drip / relayed transaction is recorded
-- here for rate limiting, abuse detection and auditability.
-- ============================================================================

CREATE TYPE relayer_tx_status AS ENUM ('PENDING', 'SENT', 'FAILED');

-- Level 1: Gas Station — automatic tBNB drip so testers never visit a faucet.
CREATE TABLE gas_drips (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_address TEXT NOT NULL CHECK (wallet_address = lower(wallet_address) AND wallet_address ~ '^0x[0-9a-f]{40}$'),
    amount_wei     NUMERIC(78, 0) NOT NULL,
    tx_hash        CHAR(66) CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
    status         relayer_tx_status NOT NULL DEFAULT 'PENDING',
    reason         TEXT NOT NULL DEFAULT 'signup',
    ip_hash        TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_gas_drips_wallet ON gas_drips (wallet_address, created_at DESC);
CREATE INDEX idx_gas_drips_created ON gas_drips (created_at DESC);

-- Level 2 (stretch): ERC-2771 trusted-forwarder meta-transactions.
-- Used ONLY for functions without encrypted inputs (certifyBudget, executePayrollRun,
-- payInvoice, requestBudgetCheck, grantAuditorAccess, revokeDisclosure, ...).
-- Encrypted-input functions (createPayrollRun, createInvoice, setBudgetCap) must stay
-- direct or go through an ERC-4337 smart account: Zama binds each input proof to
-- msg.sender, so a forwarder cannot submit them on the user's behalf.
CREATE TABLE relayed_meta_txs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_address  TEXT NOT NULL CHECK (wallet_address = lower(wallet_address) AND wallet_address ~ '^0x[0-9a-f]{40}$'),
    target_address  TEXT NOT NULL CHECK (target_address = lower(target_address) AND target_address ~ '^0x[0-9a-f]{40}$'),
    function_name   TEXT NOT NULL,
    nonce           NUMERIC(78, 0) NOT NULL,
    deadline        TIMESTAMPTZ NOT NULL,
    tx_hash         CHAR(66) CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
    status          relayer_tx_status NOT NULL DEFAULT 'PENDING',
    error           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (wallet_address, nonce)
);

CREATE INDEX idx_relayed_meta_txs_wallet ON relayed_meta_txs (wallet_address, created_at DESC);
