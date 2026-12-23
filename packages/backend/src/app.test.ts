import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

// Test-safe env (DATABASE_URL is never connected for these routes).
process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://veyro:veyro@localhost:5432/veyro_test";
process.env.JWT_SECRET ??= "test-secret-that-is-definitely-at-least-32-chars";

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

  it("serves OpenAPI spec", async () => {
    const res = await app.inject({ method: "GET", url: "/docs/json" });
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info.title).toBe("Veyro API");
  });
});
