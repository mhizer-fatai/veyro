import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AUTH } from "../config/deployment.js";
import { issueSessionToken } from "./jwt.js";
import { requireAuth } from "./guard.js";
import {
  buildSiweMessage,
  generateNonce,
  parseSiweMessage,
  verifySiweSignature,
} from "./siwe.js";
import type { AuthStore } from "./store.js";

const nonceQuerySchema = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "address must be a 20-byte hex address"),
});

const verifyBodySchema = z.object({
  message: z.string().min(40),
  signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/, "signature must be a 65-byte hex signature"),
});

export interface AuthRoutesOptions {
  store: AuthStore;
  /** Optional per-IP rate limit applied to GET /nonce (omitted = unlimited). */
  rateLimit?: { max: number; timeWindow: number | string };
}

/**
 * SIWE (Sign-In with Ethereum) authentication routes.
 *
 *   GET  /api/v1/auth/nonce?address=0x...  -> { nonce, message, expiresAt }
 *   POST /api/v1/auth/verify               -> { token, tokenType, expiresIn, user }
 *   GET  /api/v1/auth/me                   -> { user }   (Bearer token required)
 */
export async function authRoutes(app: FastifyInstance, opts: AuthRoutesOptions) {
  const { store } = opts;

  app.get(
    "/nonce",
    {
      ...(opts.rateLimit ? { config: { rateLimit: opts.rateLimit } } : {}),
      schema: {
        tags: ["auth"],
        summary: "Request a SIWE nonce + sign-in message",
        querystring: {
          type: "object",
          required: ["address"],
          properties: { address: { type: "string" } },
        },
      },
    },
    async (request, reply) => {
      const parsed = nonceQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        reply.code(400).send({ error: "bad_request", message: parsed.error.issues[0]?.message ?? "Invalid address" });
        return;
      }

      const address = parsed.data.address.toLowerCase();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + AUTH.nonceTtlSeconds * 1000);
      const nonce = generateNonce();

      await store.saveNonce({ nonce, walletAddress: address, expiresAt });

      const message = buildSiweMessage({ address, nonce, issuedAt: now, expirationTime: expiresAt, origin: request.headers.origin });
      return { nonce, message, expiresAt: expiresAt.toISOString() };
    },
  );

  app.post(
    "/verify",
    {
      schema: {
        tags: ["auth"],
        summary: "Verify a SIWE signature and issue a session JWT",
        body: {
          type: "object",
          required: ["message", "signature"],
          properties: {
            message: { type: "string" },
            signature: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const parsedBody = verifyBodySchema.safeParse(request.body);
      if (!parsedBody.success) {
        reply.code(400).send({ error: "bad_request", message: parsedBody.error.issues[0]?.message ?? "Invalid body" });
        return;
      }

      const { message, signature } = parsedBody.data;
      const parsedMessage = parseSiweMessage(message);
      if (!parsedMessage) {
        reply.code(400).send({ error: "bad_request", message: "Malformed SIWE message" });
        return;
      }

      if (parsedMessage.expirationTime.getTime() <= Date.now()) {
        reply.code(401).send({ error: "unauthorized", message: "SIWE message expired" });
        return;
      }

      const storedNonce = await store.getNonce(parsedMessage.nonce);
      if (!storedNonce || storedNonce.consumedAt) {
        reply.code(401).send({ error: "unauthorized", message: "Unknown or already used nonce" });
        return;
      }
      if (storedNonce.walletAddress !== parsedMessage.address) {
        reply.code(401).send({ error: "unauthorized", message: "Nonce was issued for a different address" });
        return;
      }
      if (storedNonce.expiresAt.getTime() <= Date.now()) {
        reply.code(401).send({ error: "unauthorized", message: "Nonce expired" });
        return;
      }

      const signatureValid = await verifySiweSignature(parsedMessage.address, message, signature);
      if (!signatureValid) {
        reply.code(401).send({ error: "unauthorized", message: "Invalid signature" });
        return;
      }

      const consumed = await store.consumeNonce(parsedMessage.nonce);
      if (!consumed) {
        reply.code(401).send({ error: "unauthorized", message: "Nonce already consumed" });
        return;
      }

      const user = await store.findOrCreateUser(parsedMessage.address);
      const token = await issueSessionToken({ userId: user.id, walletAddress: user.walletAddress });

      return {
        token,
        tokenType: "Bearer",
        expiresIn: AUTH.jwtTtlSeconds,
        user,
      };
    },
  );

  app.get(
    "/me",
    {
      preHandler: requireAuth,
      schema: {
        tags: ["auth"],
        summary: "Return the authenticated user from the session JWT",
      },
    },
    async (request) => ({
      user: {
        id: request.auth!.userId,
        walletAddress: request.auth!.walletAddress,
      },
    }),
  );
}
