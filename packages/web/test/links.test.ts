import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const seen = new Set<string>();
/** Every file a page pulls in at once. A dynamic import does not count. */
function walk(file: URL) {
  if (seen.has(file.href)) return;
  seen.add(file.href);
  for (const [, from] of readFileSync(file, "utf8").matchAll(/^(?:import|export)(?! type)[^;]*? from "([^"]+)";/gm)) {
    if (!from!.startsWith(".")) seen.add(from!);
    else for (const end of [".tsx", ".ts", "/index.tsx"]) try { walk(new URL(from! + end, file)); } catch { /* the other ending */ }
  }
}

it("keeps the wallet and encryption code out of the public page", () => {
  walk(new URL("../src/pages/Landing.tsx", import.meta.url));
  expect([...seen].some((name) => name.endsWith("/ui/morph.ts"))).toBe(true); // the walk works
  expect([...seen].filter((name) => /^(wagmi|@zama-fhe|@tanstack)/.test(name) || name.endsWith("/App.tsx"))).toEqual([]);
});
