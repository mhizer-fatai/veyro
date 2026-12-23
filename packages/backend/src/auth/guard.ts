import type { FastifyReply, FastifyRequest } from "fastify";
import { verifySessionToken } from "./jwt.js";

export interface AuthContext {
  userId: string;
  walletAddress: string;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

/**
 * Fastify preHandler: requires `Authorization: Bearer <jwt>` and attaches `request.auth`.
 */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    reply.code(401).send({ error: "unauthorized", message: "Missing Bearer token" });
    return;
  }
  const session = await verifySessionToken(header.slice("Bearer ".length).trim());
  if (!session) {
    reply.code(401).send({ error: "unauthorized", message: "Invalid or expired session" });
    return;
  }
  request.auth = session;
}
