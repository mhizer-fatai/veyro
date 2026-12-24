import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // PGlite spins up a WASM PostgreSQL per test file; integration flows take a few seconds each.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
