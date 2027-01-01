-- ============================================================================
-- 008_solvency_certificates.sql — on-chain solvency certificate records
-- ============================================================================
-- A passing solvency certificate proves (1 public bit) that the vault's
-- encrypted balance covers the obligation's gross amount plus active
-- reservations and tax escrow, and reserves the gross amount on-chain.
-- These columns mirror the latest certificate outcome and its transactions.
-- A false outcome may be superseded after funding, so they are overwritten
-- by newer request/certify events rather than being terminal.
-- ============================================================================

ALTER TABLE payroll_runs
    ADD COLUMN IF NOT EXISTS solvency_passed BOOLEAN,
    ADD COLUMN IF NOT EXISTS tx_hash_solvency_requested CHAR(66) CHECK (tx_hash_solvency_requested ~ '^0x[0-9a-f]{64}$'),
    ADD COLUMN IF NOT EXISTS tx_hash_solvency_certified CHAR(66) CHECK (tx_hash_solvency_certified ~ '^0x[0-9a-f]{64}$');

ALTER TABLE invoices
    ADD COLUMN IF NOT EXISTS solvency_passed BOOLEAN,
    ADD COLUMN IF NOT EXISTS tx_hash_solvency_requested CHAR(66) CHECK (tx_hash_solvency_requested ~ '^0x[0-9a-f]{64}$'),
    ADD COLUMN IF NOT EXISTS tx_hash_solvency_certified CHAR(66) CHECK (tx_hash_solvency_certified ~ '^0x[0-9a-f]{64}$');
