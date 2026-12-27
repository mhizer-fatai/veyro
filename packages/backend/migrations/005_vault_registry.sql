-- 005_vault_registry.sql
--
-- Per-business vaults issued by VeyroVaults ("BusinessVaultsCreated").
-- The indexer watches VeyroVaults first; every event fills this registry with the
-- business's payroll vault and bills vault. The indexer then watches each registered
-- vault's own events, and transaction verification resolves a business's vault through
-- this chain-derived registry (falling back to the owner-attested address on the org).

CREATE TABLE IF NOT EXISTS vault_registry (
    address        TEXT PRIMARY KEY CHECK (address = lower(address) AND address ~ '^0x[0-9a-f]{40}$'),
    chain_id       INTEGER NOT NULL,
    kind           TEXT NOT NULL CHECK (kind IN ('payroll', 'invoice')),
    owner_address  TEXT NOT NULL CHECK (owner_address = lower(owner_address) AND owner_address ~ '^0x[0-9a-f]{40}$'),
    org_id         UUID REFERENCES organizations(id) ON DELETE SET NULL,
    created_block  BIGINT NOT NULL,
    created_tx     CHAR(66) NOT NULL CHECK (created_tx ~ '^0x[0-9a-f]{64}$'),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (chain_id, owner_address, kind)
);

CREATE INDEX IF NOT EXISTS idx_vault_registry_org ON vault_registry (org_id, kind);
CREATE INDEX IF NOT EXISTS idx_vault_registry_chain ON vault_registry (chain_id, kind);
