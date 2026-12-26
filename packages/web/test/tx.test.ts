import { UserRejectedRequestError, BaseError } from "viem";
import { describe, expect, it } from "vitest";
import { explain } from "../src/lib/tx";

describe("explain", () => {
  it("says cancelled only when the person cancelled", () => {
    expect(explain(new BaseError("x", { cause: new UserRejectedRequestError(new Error("no")) }))).toMatch(/You cancelled/);
    expect(explain(new Error("User rejected the request."))).toMatch(/You cancelled/);
  });
  it("does not blame the person when the network rejects a transaction", () => {
    expect(explain(new Error("The network rejected this transaction. Nothing changed."))).toMatch(/network rejected/);
  });
});
