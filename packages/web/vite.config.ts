import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The backend runs on :4000. Proxying /api in dev + preview keeps the browser on
// http://localhost:5173 (matching the backend SIWE_DOMAIN / SIWE_URI defaults).
const apiProxy = {
  "/api": {
    target: process.env.VEYRO_API_TARGET ?? "http://127.0.0.1:4000",
    changeOrigin: true,
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: apiProxy,
  },
  preview: {
    port: 5173,
    strictPort: true,
    proxy: apiProxy,
  },
});
