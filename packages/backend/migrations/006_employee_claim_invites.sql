-- 006_employee_claim_invites.sql — high-entropy employee claim invites
--
-- A username alone must never bind a wallet to an employee record. The owner
-- issues a random invite token; only its SHA-256 hash is stored. Invites expire,
-- are single-use, and issuing a new one revokes every earlier unused invite.
-- Existing pending employees intentionally have no invite until the owner
-- issues/reissues one through the API.

CREATE TABLE IF NOT EXISTS employee_claim_invites (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id  UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    token_hash   CHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    expires_at   TIMESTAMPTZ NOT NULL,
    consumed_at  TIMESTAMPTZ,
    revoked_at   TIMESTAMPTZ,
    created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (expires_at > created_at),
    CHECK (consumed_at IS NULL OR revoked_at IS NULL)
);

CREATE INDEX IF NOT EXISTS idx_employee_claim_invites_employee
    ON employee_claim_invites (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_employee_claim_invites_org
    ON employee_claim_invites (org_id, created_at DESC);
