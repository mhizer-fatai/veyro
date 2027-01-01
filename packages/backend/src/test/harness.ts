import "./env.js";
import type { FastifyInstance, InjectOptions } from "fastify";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { Hex } from "viem";
import { createTestDb, type TestDb } from "./pglite.js";
import { buildApp } from "../app.js";
import { PgAuthStore } from "../auth/store.js";
import { createPermissiveChainVerifier, type ChainVerifier } from "../services/chain-verifier.js";

/** Deterministic Anvil/Hardhat accounts — test-only keys, never used on-chain. */
export const TEST_KEYS = {
  owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  approver: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  ops: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  ops2: "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
  employee: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  vendor: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  auditor: "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  stranger: "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
} as const satisfies Record<string, Hex>;

export type TestRole = keyof typeof TEST_KEYS;

export interface HarnessOptions {
  rateLimits?: { authNonceMax?: number; claimMax?: number; timeWindow?: number | string };
  /** Scripted verifier for tests that exercise on-chain transaction verification. Defaults to permissive. */
  chainVerifier?: ChainVerifier;
}

export interface SignedIn {
  key: Hex;
  account: PrivateKeyAccount;
  address: string;
  token: string;
  userId: string;
}

export interface ApiResponse<T = any> {
  status: number;
  body: T;
}

export interface Harness {
  app: FastifyInstance;
  db: TestDb;
  signIn(role: TestRole): Promise<SignedIn>;
  signInKey(key: Hex): Promise<SignedIn>;
  call<T = any>(method: string, url: string, opts?: { token?: string; payload?: unknown }): Promise<ApiResponse<T>>;
  get<T = any>(url: string, token?: string): Promise<ApiResponse<T>>;
  post<T = any>(url: string, token?: string, payload?: unknown): Promise<ApiResponse<T>>;
  patch<T = any>(url: string, token?: string, payload?: unknown): Promise<ApiResponse<T>>;
  del<T = any>(url: string, token?: string): Promise<ApiResponse<T>>;
  /** Deterministic unique 32-byte lowercase hex value (handles / tx hashes / on-chain ids). */
  nextHex(): string;
  close(): Promise<void>;
}

export function bytes32(n: number): string {
  return `0x${Math.max(0, Math.floor(n)).toString(16).padStart(64, "0")}`;
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const db = await createTestDb();

  const app = await buildApp({
    db,
    authStore: new PgAuthStore(db),
    rateLimits: { authNonceMax: 10_000, claimMax: 10_000, ...options.rateLimits },
    chainVerifier: options.chainVerifier ?? createPermissiveChainVerifier(),
  });

  const sessions = new Map<string, SignedIn>();
  let idCounter = 1000;

  async function call<T = any>(
    method: string,
    url: string,
    opts: { token?: string; payload?: unknown } = {},
  ): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {};
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    const request: InjectOptions = {
      method: method.toUpperCase() as InjectOptions["method"],
      url,
      headers,
    };
    if (opts.payload !== undefined) request.payload = opts.payload as InjectOptions["payload"];
    const res = await app.inject(request);
    let body: unknown;
    try {
      body = res.json();
    } catch {
      body = res.body;
    }
    return { status: res.statusCode, body: body as T };
  }

  async function signInKey(key: Hex): Promise<SignedIn> {
    const cached = sessions.get(key);
    if (cached) return cached;
    const account = privateKeyToAccount(key);
    const address = account.address.toLowerCase();
    const nonceRes = await call<{ nonce: string; message: string }>(
      "GET",
      `/api/v1/auth/nonce?address=${address}`,
    );
    if (nonceRes.status !== 200) {
      throw new Error(`Nonce request failed: ${nonceRes.status} ${JSON.stringify(nonceRes.body)}`);
    }
    const signature = await account.signMessage({ message: nonceRes.body.message });
    const verifyRes = await call<{ token: string; user: { id: string } }>("POST", "/api/v1/auth/verify", {
      payload: { message: nonceRes.body.message, signature },
    });
    if (verifyRes.status !== 200) {
      throw new Error(`SIWE verify failed: ${verifyRes.status} ${JSON.stringify(verifyRes.body)}`);
    }
    const session: SignedIn = {
      key,
      account,
      address,
      token: verifyRes.body.token,
      userId: verifyRes.body.user.id,
    };
    sessions.set(key, session);
    return session;
  }

  return {
    app,
    db,
    signIn: (role) => signInKey(TEST_KEYS[role]),
    signInKey,
    call,
    get: (url, token) => call("GET", url, { token }),
    post: (url, token, payload) => call("POST", url, { token, payload }),
    patch: (url, token, payload) => call("PATCH", url, { token, payload }),
    del: (url, token) => call("DELETE", url, { token }),
    nextHex: () => bytes32(idCounter++),
    async close(): Promise<void> {
      await app.close();
      await db.close();
    },
  };
}
