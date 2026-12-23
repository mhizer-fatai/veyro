-- ============================================================================
-- Veyro — Zero-Plaintext Operational Schema (PostgreSQL / Neon)
-- ============================================================================
-- HARD INVARIANT:
--   No column in this database stores a plaintext monetary amount.
--   Salaries, tax, net pay and vendor invoice totals exist ONLY as Zama FHE
--   ciphertext handles (bytes32, hex-encoded, 0x + 64 hex chars) produced by
--   the client browser and referenced by the on-chain contracts.
--
--   The database stores: organizations, RBAC, PII directories, Maker-Checker
--   workflow state, E2EE invoice attachments, on-chain tx hashes, ciphertext
--   handles, selective-disclosure grants and append-only audit logs.
-- ============================================================================

CREATE TYPE org_role AS ENUM ('OWNER', 'APPROVER', 'OPS_ADMIN', 'WORKER', 'VENDOR', 'AUDITOR');
CREATE TYPE member_status AS ENUM ('ACTIVE', 'INVITED', 'REVOKED');
CREATE TYPE payroll_run_status AS ENUM (
    'DRAFT',
    'PENDING_BUDGET_CHECK',
    'AWAITING_APPROVAL',
    'CERTIFIED',
    'EXECUTED',
    'CANCELLED'
);
CREATE TYPE invoice_status AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PAID', 'CANCELLED');
CREATE TYPE approval_entity AS ENUM ('PAYROLL_RUN', 'INVOICE');
CREATE TYPE approval_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE disclosure_entity AS ENUM ('PAYSLIP', 'INVOICE');

-- ---------------------------------------------------------------------------
-- Organizations & identity
-- ---------------------------------------------------------------------------

CREATE TABLE organizations (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                  TEXT NOT NULL,
    country_code          CHAR(2) NOT NULL DEFAULT 'NG',
    kyb_status            TEXT NOT NULL DEFAULT 'UNVERIFIED',
    base_currency         TEXT NOT NULL DEFAULT 'USDC',
    -- On-chain entity contracts (deployed per organization via DeployVeyro / factory)
    payroll_vault_address TEXT,
    invoice_pay_address   TEXT,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_address TEXT NOT NULL UNIQUE CHECK (wallet_address = lower(wallet_address) AND wallet_address ~ '^0x[0-9a-f]{40}$'),
    email          TEXT,
    display_name   TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE org_members (
    org_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role       org_role NOT NULL,
    status     member_status NOT NULL DEFAULT 'ACTIVE',
    invited_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, user_id, role)
);

CREATE INDEX idx_org_members_user ON org_members (user_id);

-- One-time SIWE nonces (hashed on read, short lived).
CREATE TABLE auth_nonces (
    nonce       TEXT PRIMARY KEY,
    wallet_address TEXT NOT NULL CHECK (wallet_address = lower(wallet_address) AND wallet_address ~ '^0x[0-9a-f]{40}$'),
    expires_at  TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Directories (off-chain PII — never written on-chain)
-- ---------------------------------------------------------------------------

CREATE TABLE employees (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id            UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id           UUID REFERENCES users(id),
    wallet_address    TEXT NOT NULL CHECK (wallet_address = lower(wallet_address) AND wallet_address ~ '^0x[0-9a-f]{40}$'),
    full_name         TEXT NOT NULL,
    email             TEXT,
    country_code      CHAR(2) NOT NULL DEFAULT 'NG',
    tax_id            TEXT,                       -- TIN (NG) / KRA PIN (KE) / TIN (GH) etc.
    department        TEXT,
    tax_template_code TEXT NOT NULL DEFAULT 'NG_PAYE',  -- NG_PAYE | KE_PAYE | GH_PAYE | CONTRACTOR_0
    tax_bps           SMALLINT NOT NULL CHECK (tax_bps BETWEEN 0 AND 10000),
    status            TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, wallet_address)
);

CREATE INDEX idx_employees_org ON employees (org_id);

CREATE TABLE vendors (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id             UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    legal_name         TEXT NOT NULL,
    wallet_address     TEXT NOT NULL CHECK (wallet_address = lower(wallet_address) AND wallet_address ~ '^0x[0-9a-f]{40}$'),
    country_code       CHAR(2) NOT NULL DEFAULT 'NG',
    tax_id             TEXT,
    wht_bps            SMALLINT NOT NULL DEFAULT 500 CHECK (wht_bps BETWEEN 0 AND 10000),
    payment_terms_days SMALLINT NOT NULL DEFAULT 30,
    contact_email      TEXT,
    status             TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, wallet_address)
);

CREATE INDEX idx_vendors_org ON vendors (org_id);

-- ---------------------------------------------------------------------------
-- Confidential payroll (handles only — NEVER amounts)
-- ---------------------------------------------------------------------------

CREATE TABLE payroll_runs (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id                   UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    onchain_run_id           CHAR(66) NOT NULL UNIQUE CHECK (onchain_run_id ~ '^0x[0-9a-f]{64}$'),
    label                    TEXT NOT NULL,
    period_start             DATE,
    period_end               DATE,
    status                   payroll_run_status NOT NULL DEFAULT 'DRAFT',

    -- Ciphertext handles (Zama FHEVM euint64/ebool as bytes32 hex)
    total_gross_handle       CHAR(66) CHECK (total_gross_handle ~ '^0x[0-9a-f]{64}$'),
    total_tax_handle         CHAR(66) CHECK (total_tax_handle ~ '^0x[0-9a-f]{64}$'),
    total_net_handle         CHAR(66) CHECK (total_net_handle ~ '^0x[0-9a-f]{64}$'),
    within_budget_handle     CHAR(66) CHECK (within_budget_handle ~ '^0x[0-9a-f]{64}$'),
    budget_passed            BOOLEAN,            -- the single public 1-bit proof outcome
    tax_escrow_handle        CHAR(66) CHECK (tax_escrow_handle ~ '^0x[0-9a-f]{64}$'),

    -- Maker / Checker + on-chain receipts
    created_by               UUID REFERENCES users(id),
    approved_by              UUID REFERENCES users(id),
    tx_hash_created          CHAR(66) CHECK (tx_hash_created ~ '^0x[0-9a-f]{64}$'),
    tx_hash_budget_requested CHAR(66) CHECK (tx_hash_budget_requested ~ '^0x[0-9a-f]{64}$'),
    tx_hash_budget_certified CHAR(66) CHECK (tx_hash_budget_certified ~ '^0x[0-9a-f]{64}$'),
    tx_hash_executed         CHAR(66) CHECK (tx_hash_executed ~ '^0x[0-9a-f]{64}$'),

    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    executed_at              TIMESTAMPTZ
);

CREATE INDEX idx_payroll_runs_org_status ON payroll_runs (org_id, status);

CREATE TABLE payslips (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id         UUID NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
    employee_id    UUID REFERENCES employees(id),
    wallet_address TEXT NOT NULL CHECK (wallet_address = lower(wallet_address) AND wallet_address ~ '^0x[0-9a-f]{40}$'),
    position       SMALLINT NOT NULL,            -- index in the encrypted batch
    tax_bps        SMALLINT NOT NULL CHECK (tax_bps BETWEEN 0 AND 10000),
    gross_handle   CHAR(66) NOT NULL CHECK (gross_handle ~ '^0x[0-9a-f]{64}$'),
    tax_handle     CHAR(66) NOT NULL CHECK (tax_handle ~ '^0x[0-9a-f]{64}$'),
    net_handle     CHAR(66) NOT NULL CHECK (net_handle ~ '^0x[0-9a-f]{64}$'),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (run_id, position)
);

CREATE INDEX idx_payslips_run ON payslips (run_id);
CREATE INDEX idx_payslips_wallet ON payslips (wallet_address);

-- ---------------------------------------------------------------------------
-- Confidential B2B invoice-to-pay (handles only — NEVER amounts)
-- ---------------------------------------------------------------------------

CREATE TABLE invoices (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id               UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    vendor_id            UUID REFERENCES vendors(id),
    onchain_invoice_id   CHAR(66) NOT NULL UNIQUE CHECK (onchain_invoice_id ~ '^0x[0-9a-f]{64}$'),
    reference_hash       CHAR(66) NOT NULL CHECK (reference_hash ~ '^0x[0-9a-f]{64}$'),
    invoice_number       TEXT NOT NULL,
    po_number            TEXT,
    due_date             DATE,
    wht_bps              SMALLINT NOT NULL DEFAULT 500 CHECK (wht_bps BETWEEN 0 AND 10000),
    status               invoice_status NOT NULL DEFAULT 'DRAFT',

    amount_handle        CHAR(66) CHECK (amount_handle ~ '^0x[0-9a-f]{64}$'),
    wht_handle           CHAR(66) CHECK (wht_handle ~ '^0x[0-9a-f]{64}$'),
    net_handle           CHAR(66) CHECK (net_handle ~ '^0x[0-9a-f]{64}$'),

    -- Client-side AES-256-GCM encrypted invoice PDF (server never holds the key)
    attachment_ciphertext BYTEA,
    attachment_iv         BYTEA,
    attachment_sha256     CHAR(66) CHECK (attachment_sha256 ~ '^0x[0-9a-f]{64}$'),

    created_by           UUID REFERENCES users(id),
    approved_by          UUID REFERENCES users(id),
    tx_hash_created      CHAR(66) CHECK (tx_hash_created ~ '^0x[0-9a-f]{64}$'),
    tx_hash_paid         CHAR(66) CHECK (tx_hash_paid ~ '^0x[0-9a-f]{64}$'),

    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    paid_at              TIMESTAMPTZ,
    UNIQUE (org_id, invoice_number)
);

CREATE INDEX idx_invoices_org_status ON invoices (org_id, status);
CREATE INDEX idx_invoices_vendor ON invoices (vendor_id);

-- ---------------------------------------------------------------------------
-- Maker-Checker approval workflow
-- ---------------------------------------------------------------------------

CREATE TABLE approvals (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id           UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    entity_type      approval_entity NOT NULL,
    entity_id        UUID NOT NULL,
    step             SMALLINT NOT NULL DEFAULT 1,
    required_role    org_role NOT NULL DEFAULT 'APPROVER',
    status           approval_status NOT NULL DEFAULT 'PENDING',
    approver_user_id UUID REFERENCES users(id),
    note             TEXT,
    decided_at       TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_approvals_entity ON approvals (entity_type, entity_id);
CREATE INDEX idx_approvals_org_status ON approvals (org_id, status);

-- ---------------------------------------------------------------------------
-- Compliance: auditors, selective disclosure grants
-- ---------------------------------------------------------------------------

CREATE TABLE compliance_auditors (
    org_id             UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    auditor_wallet     TEXT NOT NULL CHECK (auditor_wallet = lower(auditor_wallet) AND auditor_wallet ~ '^0x[0-9a-f]{40}$'),
    display_name       TEXT,
    firm               TEXT,
    approved           BOOLEAN NOT NULL DEFAULT TRUE,
    tx_hash_set        CHAR(66) CHECK (tx_hash_set ~ '^0x[0-9a-f]{64}$'),
    tx_hash_granted    CHAR(66) CHECK (tx_hash_granted ~ '^0x[0-9a-f]{64}$'),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, auditor_wallet)
);

CREATE TABLE disclosure_grants (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    onchain_grant_id CHAR(66) NOT NULL UNIQUE CHECK (onchain_grant_id ~ '^0x[0-9a-f]{64}$'),
    entity_type     disclosure_entity NOT NULL,
    entity_id       UUID NOT NULL,
    grantor_wallet  TEXT NOT NULL CHECK (grantor_wallet = lower(grantor_wallet) AND grantor_wallet ~ '^0x[0-9a-f]{40}$'),
    viewer_wallet   TEXT NOT NULL CHECK (viewer_wallet = lower(viewer_wallet) AND viewer_wallet ~ '^0x[0-9a-f]{40}$'),
    label           TEXT,
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ,
    tx_hash_granted CHAR(66) CHECK (tx_hash_granted ~ '^0x[0-9a-f]{64}$'),
    tx_hash_revoked CHAR(66) CHECK (tx_hash_revoked ~ '^0x[0-9a-f]{64}$'),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_disclosure_viewer ON disclosure_grants (viewer_wallet);
CREATE INDEX idx_disclosure_entity ON disclosure_grants (entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- On-chain event indexer (idempotent) + append-only audit log
-- ---------------------------------------------------------------------------

CREATE TABLE indexed_events (
    id               BIGSERIAL PRIMARY KEY,
    chain_id         INTEGER NOT NULL,
    block_number     BIGINT NOT NULL,
    tx_hash          CHAR(66) NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
    log_index        INTEGER NOT NULL,
    contract_address TEXT NOT NULL CHECK (contract_address = lower(contract_address)),
    event_name       TEXT NOT NULL,
    payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
    processed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (chain_id, tx_hash, log_index)
);

CREATE INDEX idx_indexed_events_name ON indexed_events (chain_id, event_name, block_number);

CREATE TABLE indexer_cursor (
    chain_id     INTEGER NOT NULL,
    contract_key TEXT NOT NULL,
    last_block   BIGINT NOT NULL DEFAULT 0,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (chain_id, contract_key)
);

CREATE TABLE audit_log (
    id            BIGSERIAL PRIMARY KEY,
    org_id        UUID REFERENCES organizations(id) ON DELETE SET NULL,
    actor_user_id UUID REFERENCES users(id),
    actor_wallet  TEXT,
    action        TEXT NOT NULL,
    entity_type   TEXT,
    entity_id     TEXT,
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,  -- MUST NOT contain amounts
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_log_org ON audit_log (org_id, created_at DESC);
