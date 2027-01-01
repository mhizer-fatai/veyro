-- Salt for the on-chain invoice reference commitment. The commitment is
-- keccak256(domain, vendorWallet, invoiceNumber, dueDate, salt). The salt is
-- private backend data: it is never returned by invoice APIs or audit logs.
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS reference_salt CHAR(66)
  CHECK (reference_salt IS NULL OR reference_salt ~ '^0x[0-9a-f]{64}$');
