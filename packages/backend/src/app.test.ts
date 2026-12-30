import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

// Test-safe secrets (DATABASE_URL is never connected for these routes).
process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://veyro:veyro@localhost:5432/veyro_test";
process.env.JWT_SECRET ??= "test-secret-that-is-definitely-at-least-32-chars";
process.env.RELAYER_PRIVATE_KEY = "";
process.env.BSC_TESTNET_RPC_URL = "";

let app: FastifyInstance;

beforeAll(async () => {
  const { buildApp } = await import("./app.js");
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
});

describe("system routes", () => {
  it("GET /api/v1/health returns ok", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/health" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe("ok");
    expect(body.service).toBe("veyro-backend");
    expect(body.chainId).toBe(97);
  });

  it("answers CORS only for allowed pages (the site in production, local pages in development)", async () => {
    const allowed = await app.inject({ method: "OPTIONS", url: "/api/v1/health", headers: { origin: "http://localhost:5173", "access-control-request-method": "GET" } });
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    const blocked = await app.inject({ method: "OPTIONS", url: "/api/v1/health", headers: { origin: "https://evil.example", "access-control-request-method": "GET" } });
    expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("serves OpenAPI spec", async () => {
    const res = await app.inject({ method: "GET", url: "/docs/json" });
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info.title).toBe("Veyro API");
  });
});
