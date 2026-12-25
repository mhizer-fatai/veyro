-- ============================================================================
-- 003_workflow.sql — backend workflow support
-- ============================================================================
-- Additive changes required by the Phase 2 operational backend:
--   • organizations.created_by records the founding user (audit trail)
--   • one membership row per (org, user); role is mutable
--   • tx_hash_cancelled on payroll_runs / invoices records the cancel tx
--   • auditor_access_grants records per-run / per-invoice auditor ACL grants
--     (tx hash + auditor wallet) alongside the on-chain VeyroComplianceACL
-- ============================================================================

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id);

-- Single membership per user per organization (existing PK keeps role visible).
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_members_org_user
    ON org_members (org_id, user_id);

ALTER TABLE payroll_runs
    ADD COLUMN IF NOT EXISTS tx_hash_cancelled CHAR(66) CHECK (tx_hash_cancelled ~ '^0x[0-9a-f]{64}$');

ALTER TABLE invoices
    ADD COLUMN IF NOT EXISTS tx_hash_cancelled CHAR(66) CHECK (tx_hash_cancelled ~ '^0x[0-9a-f]{64}$');

CREATE TABLE IF NOT EXISTS auditor_access_grants (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    entity_type    approval_entity NOT NULL,
    entity_id      UUID NOT NULL,
    auditor_wallet TEXT NOT NULL CHECK (auditor_wallet = lower(auditor_wallet) AND auditor_wallet ~ '^0x[0-9a-f]{40}$'),
    tx_hash        CHAR(66) NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (entity_type, entity_id, auditor_wallet)
);

CREATE INDEX IF NOT EXISTS idx_auditor_access_org ON auditor_access_grants (org_id);
CREATE INDEX IF NOT EXISTS idx_auditor_access_entity ON auditor_access_grants (entity_type, entity_id);
