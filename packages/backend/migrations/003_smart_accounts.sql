-- ============================================================================
-- 003_smart_accounts.sql — ERC-4337 smart accounts (POST-HACKATHON ROADMAP)
-- ============================================================================
-- NOT WIRED IN THE HACKATHON BUILD (hackathon auth = connect wallet + SIWE).
-- Reserved now so the schema is ready for the Web2-like login upgrade after
-- the hackathon: Google OAuth -> embedded signer -> ERC-4337 smart account.
--
-- In that model the smart account is the on-chain `msg.sender`:
--   • Zama encrypted inputs are bound to (contract, smart account) → valid.
--   • User decryption permits are verified via ERC-1271 (supported by Zama KMS).
--   • Gas is sponsored by a paymaster / relayer → users never hold tBNB.
-- ============================================================================

CREATE TABLE smart_accounts (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    address          TEXT NOT NULL UNIQUE CHECK (address = lower(address) AND address ~ '^0x[0-9a-f]{40}$'),
    provider         TEXT NOT NULL DEFAULT 'privy' CHECK (provider IN ('privy', 'zerodev', 'pimlico', 'custom')),
    auth_method      TEXT NOT NULL DEFAULT 'google' CHECK (auth_method IN ('google', 'email', 'passkey', 'wallet')),
    external_subject TEXT,                         -- provider's user id / DID (e.g. Privy DID)
    deployed         BOOLEAN NOT NULL DEFAULT FALSE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_smart_accounts_user ON smart_accounts (user_id);

-- Paymaster sponsorship ledger (gas paid by Veyro, per user operation).
CREATE TABLE sponsored_userops (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_address TEXT NOT NULL CHECK (wallet_address = lower(wallet_address) AND wallet_address ~ '^0x[0-9a-f]{40}$'),
    target_address TEXT NOT NULL CHECK (target_address = lower(target_address) AND target_address ~ '^0x[0-9a-f]{40}$'),
    function_name  TEXT,
    userop_hash    CHAR(66) CHECK (userop_hash ~ '^0x[0-9a-f]{64}$'),
    tx_hash        CHAR(66) CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
    gas_wei        NUMERIC(78, 0),
    status         relayer_tx_status NOT NULL DEFAULT 'PENDING',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sponsored_userops_wallet ON sponsored_userops (wallet_address, created_at DESC);
