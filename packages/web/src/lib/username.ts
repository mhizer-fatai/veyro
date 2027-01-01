/** Reads a username the way people type it: with or without the @, in any case. */
export const cleanUsername = (text: string) => text.trim().replace(/^@+/, "").toLowerCase();

/** What is wrong with a username, in the server's own rules. Null when it is fine. */
export function usernameProblem(text: string): string | null {
  const name = cleanUsername(text);
  if (!name) return "Enter a username";
  if (name.length < 3 || name.length > 30) return "Use 3 to 30 characters";
  return /^[a-z0-9][a-z0-9._-]*[a-z0-9]$/.test(name) ? null : "Use letters, numbers, dots, dashes and underscores. Start and end with a letter or a number";
}

/**
 * The page where an employee claims a username. The single-use invite token is
 * in the URL fragment, not the query string, so it is not sent to the web host.
 */
export const claimLink = (username: string, inviteToken: string, origin = location.origin) =>
  `${origin}/app/start?as=employee&claim=${encodeURIComponent(username)}#invite=${encodeURIComponent(inviteToken)}`;
export const inviteMessage = (username: string, inviteToken: string, origin = location.origin) =>
  `Sign up as an Employee on Veyro and claim @${username} with this private invite link (expires in 7 days, works once): ${claimLink(username, inviteToken, origin)}`;
/** Reads the invite token from a claim link fragment. */
export const inviteTokenFromHash = (hash: string) => new URLSearchParams(hash.replace(/^#/, "")).get("invite") ?? "";
export const payMeMessage = (name: string, username: string) => `Pay ${name} on Veyro. Add us as a business partner with our business username: @${username}`;
