/** Veyro's server. It keeps names, roles and approvals. It never receives an amount, only the encrypted references the contract made. */
const base = import.meta.env.VITE_API_URL?.replace(/\/+$/, "");

/** Without a server address the app still works from the chain alone, and the company screens stay away. */
export const hasServer = !!base;

export class ServerError extends Error {
  constructor(message: string, readonly status: number, readonly details?: unknown) {
    super(message);
  }
}

export type Send = <T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: object) => Promise<T>;

export const server = (token?: string): Send => async <T>(method: string, path: string, body?: object) => {
  let response: Response;
  try {
    response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ServerError("Could not reach the Veyro server. Check your connection and try again.", 0);
  }
  if (response.status === 204) return undefined as T;
  const answer = await response.json().catch(() => null);
  if (response.ok && answer !== null) return answer as T;
  throw new ServerError(typeof answer?.message === "string" ? answer.message : "The Veyro server could not do this. Try again.", response.status, answer?.details);
};
