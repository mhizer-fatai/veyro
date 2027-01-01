import { describe, expect, it } from "vitest";
import { loggerOptions, SENSITIVE_LOG_PATHS } from "../http/logging.js";
import { sanitizeAuditMetadata } from "../repositories/audit.js";
import { invoiceReferenceCommitment } from "../services/invoices.js";

describe("confidentiality helpers", () => {
  it("drops PII and secrets from audit metadata recursively", () => {
    expect(
      sanitizeAuditMetadata({
        invoiceNumber: "INV-1",
        username: "ada.ng",
        nested: { email: "ada@example.com", referenceSalt: "0xsecret", count: 2 },
        label: "January payroll",
        txHash: "0xabc",
      }),
    ).toEqual({ nested: { count: 2 }, txHash: "0xabc" });
  });

  it("configures log redaction for credentials, salts, and PII", () => {
    expect(SENSITIVE_LOG_PATHS).toContain("req.headers.authorization");
    expect(SENSITIVE_LOG_PATHS).toContain("req.body.inviteToken");
    expect(SENSITIVE_LOG_PATHS).toContain("req.body.referenceSalt");
    expect(loggerOptions("production")).toMatchObject({ redact: { censor: "[redacted]" } });
    expect(loggerOptions("test")).toBe(false);
  });

  it("salted invoice commitments change with the salt and bind vendor/number/date", () => {
    const base = {
      vendorWallet: "0x1111111111111111111111111111111111111111",
      invoiceNumber: "INV-2027-001",
      dueDate: "2027-02-15",
    };
    const a = invoiceReferenceCommitment({ ...base, salt: `0x${"11".repeat(32)}` });
    const b = invoiceReferenceCommitment({ ...base, salt: `0x${"22".repeat(32)}` });
    const c = invoiceReferenceCommitment({ ...base, invoiceNumber: "INV-2027-002", salt: `0x${"11".repeat(32)}` });
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });
});
