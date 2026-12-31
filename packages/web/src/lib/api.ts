/** Veyro's server. It keeps accounts, usernames, people, suppliers and records. It never receives an amount, only the encrypted references the contract made. Without an address it is on the same host as the app. */
const base = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");
/** Where the API lives (also used for public, unauthenticated reads such as event-block hints). */
export const API_BASE = base;

export class ServerError extends Error {
  /** `code` is the server's own name for the problem, like "username_taken". */
  constructor(message: string, readonly status: number, readonly code?: string, readonly details?: unknown) {
    super(message);
  }
}

export const codeOf = (error: unknown) => (error instanceof ServerError ? error.code : undefined);

export type Send = <T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: object) => Promise<T>;

export const server = (token?: string): Send => async <T>(method: string, path: string, body?: object) => {
  let response: Response;
  try {
    response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
      // Generous on purpose: the server may be waking a sleeping database, and giving up early
      // would make the person retry something that actually succeeded.
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw new ServerError("Could not reach the Veyro server. Check your connection and try again.", 0);
  }
  if (response.status === 204) return undefined as T;
  const answer = await response.json().catch(() => null);
  if (response.ok && answer !== null) return answer as T;
  throw new ServerError(typeof answer?.message === "string" ? answer.message : "The Veyro server could not do this. Try again.", response.status, answer?.error, answer?.details);
};
