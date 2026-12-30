import { SignJWT, jwtVerify } from "jose";
import { AUTH } from "../config/deployment.js";
import { env } from "../config/env.js";

const encoder = new TextEncoder();
const secret = encoder.encode(env.JWT_SECRET);
const ISSUER = "veyro-backend";

export interface SessionPayload {
  userId: string;
  walletAddress: string;
}

/** Signs a short-lived HS256 session JWT for an authenticated wallet/user. */
export async function issueSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ wallet: payload.walletAddress })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.userId)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${AUTH.jwtTtlSeconds}s`)
    .sign(secret);
}

/** Verifies a session JWT. Returns null when invalid or expired. */
export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, secret, { issuer: ISSUER });
    if (typeof payload.sub !== "string" || typeof payload.wallet !== "string") return null;
    return { userId: payload.sub, walletAddress: payload.wallet };
  } catch {
    return null;
  }
}
