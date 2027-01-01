import { expect, it } from "vitest";
import { claimLink, cleanUsername, inviteMessage, inviteTokenFromHash, usernameProblem } from "../src/lib/username";

it("takes a username the way people type it", () => {
  expect(cleanUsername(" @Ada.Obi ")).toBe("ada.obi");
  expect(usernameProblem("@Ada.Obi")).toBeNull();
});

it("refuses what the server refuses", () => {
  for (const name of ["", "ab", ".ada", "ada-", "ada obi", "a".repeat(31)]) expect(usernameProblem(name)).not.toBeNull();
  expect(usernameProblem("a".repeat(30))).toBeNull();
});

it("invites someone with a private single-use link that fills in the username", () => {
  const token = "A".repeat(43);
  expect(claimLink("ada", token, "https://x.test")).toBe(`https://x.test/app/start?as=employee&claim=ada#invite=${token}`);
  expect(inviteMessage("ada", token, "https://x.test")).toContain("claim @ada");
  expect(inviteMessage("ada", token, "https://x.test")).toContain("works once");
  expect(inviteTokenFromHash(`#invite=${token}`)).toBe(token);
  expect(inviteTokenFromHash("")).toBe("");
});
