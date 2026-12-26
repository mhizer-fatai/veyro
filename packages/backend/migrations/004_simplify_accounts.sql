-- ============================================================================
-- 004_simplify_accounts.sql — two account types, usernames, owner-only flows
-- ============================================================================
-- Product simplification:
--   • Only Business (owner) and Employee accounts remain.
--   • Businesses and employees get globally unique lowercase @usernames.
--     Employees are added by username and claim it later with their wallet.
--   • Suppliers are other Veyro businesses, added by their business username.
--   • Second-person approvals, auditors, disclosures and extra roles are gone.
--   • approved_by columns become confirmed_by (owner's single Review & confirm).
--
-- Existing rows are backfilled deterministically so this migration can run on
-- databases that already contain interim test data.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Usernames on organizations + employees
-- ---------------------------------------------------------------------------

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ;

-- Employees can exist before they claim (no wallet yet).
ALTER TABLE employees ALTER COLUMN wallet_address DROP NOT NULL;
ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_org_id_wallet_address_key;

-- Deterministic legacy handles: biz-<12 hex>, emp-<12 hex> (valid + unique).
UPDATE organizations
   SET username = 'biz-' || left(replace(id::text, '-', ''), 12)
 WHERE username IS NULL;

UPDATE employees
   SET username = 'emp-' || left(replace(id::text, '-', ''), 12)
 WHERE username IS NULL;

UPDATE employees
   SET claimed_at = COALESCE(updated_at, created_at)
 WHERE user_id IS NOT NULL AND claimed_at IS NULL;

ALTER TABLE organizations ALTER COLUMN username SET NOT NULL;
ALTER TABLE employees ALTER COLUMN username SET NOT NULL;

ALTER TABLE organizations
  ADD CONSTRAINT organizations_username_format
  CHECK (username = lower(username) AND username ~ '^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$');
ALTER TABLE organizations
  ADD CONSTRAINT organizations_username_key UNIQUE (username);

ALTER TABLE employees
  ADD CONSTRAINT employees_username_format
  CHECK (username = lower(username) AND username ~ '^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$');
ALTER TABLE employees
  ADD CONSTRAINT employees_username_key UNIQUE (username);

-- ---------------------------------------------------------------------------
-- 2. Global username registry (one namespace for businesses + employees)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS usernames (
    username     TEXT PRIMARY KEY
                 CHECK (username = lower(username) AND username ~ '^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$'),
    account_type TEXT NOT NULL CHECK (account_type IN ('BUSINESS', 'EMPLOYEE')),
    claimed_by   UUID REFERENCES users(id) ON DELETE SET NULL,
    claimed_at   TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_usernames_claimed_by ON usernames (claimed_by);

INSERT INTO usernames (username, account_type, claimed_by, claimed_at, created_at)
SELECT username, 'BUSINESS', created_by, created_at, created_at
  FROM organizations
ON CONFLICT (username) DO NOTHING;

INSERT INTO usernames (username, account_type, claimed_by, claimed_at, created_at)
SELECT username, 'EMPLOYEE', user_id, claimed_at, created_at
  FROM employees
ON CONFLICT (username) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Suppliers are other Veyro businesses (added by business username)
-- ---------------------------------------------------------------------------

ALTER TABLE vendors
  ADD COLUMN IF NOT EXISTS supplier_org_id UUID REFERENCES organizations(id) ON DELETE SET NULL;

ALTER TABLE vendors ALTER COLUMN wallet_address DROP NOT NULL;
ALTER TABLE vendors DROP CONSTRAINT IF EXISTS vendors_org_id_wallet_address_key;

-- Best-effort backfill for legacy test vendors: match a business owned by the
-- vendor's old wallet address.
UPDATE vendors v
   SET supplier_org_id = match.org_id
  FROM (
        SELECT DISTINCT ON (v2.id) v2.id AS vendor_id, o.id AS org_id
          FROM vendors v2
          JOIN users u ON u.wallet_address = v2.wallet_address
          JOIN organizations o ON o.created_by = u.id
         ORDER BY v2.id, o.created_at
       ) match
 WHERE v.id = match.vendor_id
   AND v.supplier_org_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_vendors_supplier_org ON vendors (supplier_org_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_vendors_org_supplier
  ON vendors (org_id, supplier_org_id) WHERE supplier_org_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Single-owner Review & confirm replaces second-person approvals
-- ---------------------------------------------------------------------------

ALTER TABLE payroll_runs RENAME COLUMN approved_by TO confirmed_by;
ALTER TABLE invoices RENAME COLUMN approved_by TO confirmed_by;

-- Legacy interim test rows waiting for a second approver are reset to drafts.
UPDATE payroll_runs SET status = 'DRAFT' WHERE status = 'AWAITING_APPROVAL';
UPDATE invoices SET status = 'DRAFT' WHERE status = 'PENDING_APPROVAL';

-- ---------------------------------------------------------------------------
-- 5. Retire approvals / auditors / disclosures / memberships
-- ---------------------------------------------------------------------------

DROP TABLE IF EXISTS approvals;
DROP TABLE IF EXISTS auditor_access_grants;
DROP TABLE IF EXISTS disclosure_grants;
DROP TABLE IF EXISTS compliance_auditors;
DROP TABLE IF EXISTS org_members;
