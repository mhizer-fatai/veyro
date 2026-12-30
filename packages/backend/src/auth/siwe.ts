import { randomBytes } from "node:crypto";
import { verifyMessage } from "viem";
import { CHAIN_ID, isAllowedOrigin, webOriginFor } from "../config/deployment.js";

/** 32-hex-character nonce (16 random bytes). */
export const NONCE_PATTERN = /^[0-9a-f]{32}$/;

export function generateNonce(): string {
  return randomBytes(16).toString("hex");
}

export interface SiweMessageParams {
  address: string;
  nonce: string;
  issuedAt: Date;
  expirationTime: Date;
  /** Origin of the page that asked (the request's Origin header). The public site is used when absent or not allowed. */
  origin?: string;
}

/** Builds an EIP-4361 (Sign-In with Ethereum) message for the page the person is signing in on. */
export function buildSiweMessage(params: SiweMessageParams): string {
  const address = params.address.toLowerCase();
  const uri = webOriginFor(params.origin);
  const domain = new URL(uri).host;
  return [
    `${domain} wants you to sign in with your Ethereum account:`,
    address,
    "",
    "Sign in to Veyro — confidential payroll & B2B payments on BNB Smart Chain.",
    "",
    `URI: ${uri}`,
    "Version: 1",
    `Chain ID: ${CHAIN_ID}`,
    `Nonce: ${params.nonce}`,
    `Issued At: ${params.issuedAt.toISOString()}`,
    `Expiration Time: ${params.expirationTime.toISOString()}`,
  ].join("\n");
}

export interface ParsedSiweMessage {
  address: string;
  nonce: string;
  expirationTime: Date;
}

/**
 * Parses the fields we rely on back out of a SIWE message. Returns null if malformed or if the
 * message was written for a website origin this backend does not serve (see config/deployment.ts).
 */
export function parseSiweMessage(message: string): ParsedSiweMessage | null {
  const domainMatch = /^(\S+) wants you to sign in with your Ethereum account:\n/.exec(message);
  const uriMatch = /^URI: (\S+)$/m.exec(message);
  if (!domainMatch || !uriMatch) return null;

  const uri = uriMatch[1]!;
  let host: string;
  try {
    host = new URL(uri).host;
  } catch {
    return null;
  }
  // The message must name an allowed site, and its first line must name that same site.
  if (!isAllowedOrigin(uri) || host !== domainMatch[1]) return null;

  const addressMatch = /wants you to sign in with your Ethereum account:\n(0x[0-9a-fA-F]{40})\n/.exec(message);
  const nonceMatch = /^Nonce: ([0-9a-f]{32})$/m.exec(message);
  const expirationMatch = /^Expiration Time: (.+)$/m.exec(message);
  if (!addressMatch || !nonceMatch || !expirationMatch) return null;

  const expirationTime = new Date(expirationMatch[1]!.trim());
  if (Number.isNaN(expirationTime.getTime())) return null;

  return {
    address: addressMatch[1]!.toLowerCase(),
    nonce: nonceMatch[1]!,
    expirationTime,
  };
}

/** Verifies the EIP-191 signature over the SIWE message using the claimed address. */
export async function verifySiweSignature(address: string, message: string, signature: string): Promise<boolean> {
  try {
    return await verifyMessage({
      address: address as `0x${string}`,
      message,
      signature: signature as `0x${string}`,
    });
  } catch {
    return false;
  }
}
