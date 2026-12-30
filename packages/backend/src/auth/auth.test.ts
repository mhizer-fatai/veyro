import { beforeAll, afterAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { privateKeyToAccount } from "viem/accounts";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://veyro:veyro@localhost:5432/veyro_test";
process.env.JWT_SECRET ??= "test-secret-that-is-definitely-at-least-32-chars";
process.env.RELAYER_PRIVATE_KEY = "";
process.env.BSC_TESTNET_RPC_URL = "";

const account = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const address = account.address.toLowerCase();

let app: FastifyInstance;

beforeAll(async () => {
  const { buildApp } = await import("../app.js");
  const { MemoryAuthStore } = await import("./store.js");
  app = await buildApp({ authStore: new MemoryAuthStore() });
});

afterAll(async () => {
  await app.close();
});

async function requestChallenge(): Promise<{ nonce: string; message: string }> {
  const res = await app.inject({ method: "GET", url: `/api/v1/auth/nonce?address=${address}` });
  expect(res.statusCode).toBe(200);
  return res.json();
}

describe("SIWE authentication", () => {
  it("issues a nonce + EIP-4361 message", async () => {
    const { nonce, message } = await requestChallenge();
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(message).toContain(`wants you to sign in with your Ethereum account:\n${address}`);
    expect(message).toContain(`Nonce: ${nonce}`);
    expect(message).toContain("Chain ID: 97");
  });

  it("writes the sign-in message for the page that asked, and refuses messages for other sites", async () => {
    // The local web app asks from http://localhost:5173: the message names that site.
    const res = await app.inject({ method: "GET", url: `/api/v1/auth/nonce?address=${address}`, headers: { origin: "http://localhost:5173" } });
    expect(res.statusCode).toBe(200);
    const { message } = res.json();
    expect(message.startsWith("localhost:5173 wants you to sign in with your Ethereum account:\n")).toBe(true);
    expect(message).toContain("URI: http://localhost:5173");

    // A message written for some other website is refused, even with a real nonce and a valid signature.
    const forged = message.replace("localhost:5173 wants you", "evil.example wants you").replace("URI: http://localhost:5173", "URI: https://evil.example");
    const forgedSignature = await account.signMessage({ message: forged });
    const refused = await app.inject({ method: "POST", url: "/api/v1/auth/verify", payload: { message: forged, signature: forgedSignature } });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().message).toBe("Malformed SIWE message");

    // The refused attempt did not consume the nonce: the genuine message still signs in.
    const signature = await account.signMessage({ message });
    const ok = await app.inject({ method: "POST", url: "/api/v1/auth/verify", payload: { message, signature } });
    expect(ok.statusCode).toBe(200);
  });

  it("rejects an invalid address", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/auth/nonce?address=not-an-address" });
    expect(res.statusCode).toBe(400);
  });

  it("verifies a valid signature, returns a JWT and serves /me", async () => {
    const { message } = await requestChallenge();
    const signature = await account.signMessage({ message });

    const verifyRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/verify",
      payload: { message, signature },
    });
    expect(verifyRes.statusCode).toBe(200);
    const body = verifyRes.json();
    expect(body.tokenType).toBe("Bearer");
    expect(body.token.split(".")).toHaveLength(3);
    expect(body.user.walletAddress).toBe(address);

    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${body.token}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().user.walletAddress).toBe(address);
  });

  it("rejects a replayed nonce", async () => {
    const { message } = await requestChallenge();
    const signature = await account.signMessage({ message });

    const first = await app.inject({ method: "POST", url: "/api/v1/auth/verify", payload: { message, signature } });
    expect(first.statusCode).toBe(200);

    const replay = await app.inject({ method: "POST", url: "/api/v1/auth/verify", payload: { message, signature } });
    expect(replay.statusCode).toBe(401);
  });

  it("rejects a signature from a different wallet", async () => {
    const { message } = await requestChallenge();
    const attacker = privateKeyToAccount(
      "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
    );
    const signature = await attacker.signMessage({ message });

    const res = await app.inject({ method: "POST", url: "/api/v1/auth/verify", payload: { message, signature } });
    expect(res.statusCode).toBe(401);
  });

  it("requires a Bearer token on /me", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/auth/me" });
    expect(res.statusCode).toBe(401);

    const bad = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: "Bearer not-a-real-jwt" },
    });
    expect(bad.statusCode).toBe(401);
  });
});
