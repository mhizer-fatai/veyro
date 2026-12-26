import { expect, it } from "vitest";
import { claimLink, cleanUsername, inviteMessage, usernameProblem } from "../src/lib/username";

it("takes a username the way people type it", () => {
  expect(cleanUsername(" @Ada.Obi ")).toBe("ada.obi");
  expect(usernameProblem("@Ada.Obi")).toBeNull();
});

it("refuses what the server refuses", () => {
  for (const name of ["", "ab", ".ada", "ada-", "ada obi", "a".repeat(31)]) expect(usernameProblem(name)).not.toBeNull();
  expect(usernameProblem("a".repeat(30))).toBeNull();
});

it("invites someone with a link that fills in the username", () => {
  expect(claimLink("ada", "https://x.test")).toBe("https://x.test/app/start?as=employee&claim=ada");
  expect(inviteMessage("ada", "https://x.test")).toContain("claim @ada");
});
