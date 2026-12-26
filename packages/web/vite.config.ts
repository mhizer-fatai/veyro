import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The SDK starts a web worker from its own files, so it must not be pre-bundled.
  optimizeDeps: { exclude: ["@zama-fhe/sdk", "@fhevm/sdk"] },
  worker: { format: "es" },
  server: { port: 5173 },
});
