import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, errorMessage, setAuthToken, setUnauthorizedHandler } from "../lib/api";
import type { CreateOrgInput, Organization, UpdateOrgInput, User } from "../lib/types";
import type { SignedInSession, WalletKind } from "../lib/wallet";

const SESSION_KEY = "veyro.session.v1";
const ORG_KEY = "veyro.orgId";

interface StoredSession {
  token: string;
  user: User;
  walletKind: WalletKind;
}

export interface SessionContextValue {
  /** True once the initial session restore (including workspace list) has finished. */
  ready: boolean;
  session: StoredSession | null;
  user: User | null;
  orgs: Organization[];
  orgsLoading: boolean;
  orgsError: string | null;
  currentOrg: Organization | null;
  authNotice: string | null;
  dismissAuthNotice: () => void;
  completeSignIn: (result: SignedInSession, walletKind: WalletKind) => Promise<void>;
  signOut: (reason?: string) => void;
  refreshOrgs: (options?: { selectOrgId?: string }) => Promise<Organization[]>;
  selectOrg: (orgId: string) => void;
  createOrg: (input: CreateOrgInput) => Promise<Organization>;
  updateOrg: (patch: UpdateOrgInput) => Promise<Organization>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

function readStoredSession(): StoredSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (!parsed.token || !parsed.user?.id || !parsed.user?.walletAddress) return null;
    return {
      token: parsed.token,
      user: parsed.user,
      walletKind: parsed.walletKind === "local" ? "local" : "injected",
    };
  } catch {
    return null;
  }
}

function writeStoredSession(session: StoredSession): void {
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage can be unavailable (private mode / quota). The in-memory session still works.
  }
}

function clearStoredSession(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore.
  }
}

function readStoredOrgId(): string | null {
  try {
    return window.localStorage.getItem(ORG_KEY);
  } catch {
    return null;
  }
}

function writeStoredOrgId(orgId: string | null): void {
  try {
    if (orgId) window.localStorage.setItem(ORG_KEY, orgId);
    else window.localStorage.removeItem(ORG_KEY);
  } catch {
    // Ignore.
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<StoredSession | null>(null);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [orgsLoading, setOrgsLoading] = useState(false);
  const [orgsError, setOrgsError] = useState<string | null>(null);
  const [currentOrgId, setCurrentOrgId] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const sessionRef = useRef<StoredSession | null>(null);
  const currentOrgIdRef = useRef<string | null>(null);
  currentOrgIdRef.current = currentOrgId;

  const applySession = useCallback((next: StoredSession | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const applyOrgs = useCallback((list: Organization[], preferredOrgId?: string) => {
    setOrgs(list);
    setCurrentOrgId((previous) => {
      const candidates = [preferredOrgId, previous, readStoredOrgId()];
      for (const candidate of candidates) {
        if (candidate && list.some((org) => org.id === candidate)) return candidate;
      }
      return list[0]?.id ?? null;
    });
  }, []);

  const signOut = useCallback(
    (reason?: string) => {
      clearStoredSession();
      writeStoredOrgId(null);
      setAuthToken(null);
      applySession(null);
      setOrgs([]);
      setOrgsError(null);
      setCurrentOrgId(null);
      if (reason) setAuthNotice(reason);
      if (window.location.hash && window.location.hash !== "#/") window.location.hash = "#/";
    },
    [applySession],
  );

  // Register the global 401 handler once. Only reacts when a session is active.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (!sessionRef.current) return;
      signOut("Your session expired. Please sign in again.");
    });
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  // Restore a persisted session on first load.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = readStoredSession();
      if (!stored) {
        setReady(true);
        return;
      }
      setAuthToken(stored.token);
      try {
        const me = await api.auth.me();
        if (cancelled) return;
        const refreshed: StoredSession = { ...stored, user: me.user };
        applySession(refreshed);
        writeStoredSession(refreshed);
        const response = await api.orgs.list();
        if (cancelled) return;
        applyOrgs(response.organizations);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          setAuthNotice("Your session expired. Please sign in again.");
        }
        clearStoredSession();
        setAuthToken(null);
        applySession(null);
        setOrgs([]);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    writeStoredOrgId(currentOrgId);
  }, [currentOrgId]);

  const refreshOrgs = useCallback(
    async (options?: { selectOrgId?: string }): Promise<Organization[]> => {
      setOrgsLoading(true);
      setOrgsError(null);
      try {
        const response = await api.orgs.list();
        applyOrgs(response.organizations, options?.selectOrgId);
        return response.organizations;
      } catch (err) {
        setOrgsError(errorMessage(err));
        throw err;
      } finally {
        setOrgsLoading(false);
      }
    },
    [applyOrgs],
  );

  const completeSignIn = useCallback(
    async (result: SignedInSession, walletKind: WalletKind): Promise<void> => {
      const stored: StoredSession = { token: result.token, user: result.user, walletKind };
      setAuthNotice(null);
      setAuthToken(result.token);
      applySession(stored);
      writeStoredSession(stored);
      setOrgsLoading(true);
      setOrgsError(null);
      try {
        const response = await api.orgs.list();
        applyOrgs(response.organizations);
      } catch (err) {
        setOrgs([]);
        setOrgsError(errorMessage(err));
      } finally {
        setOrgsLoading(false);
      }
    },
    [applyOrgs, applySession],
  );

  const selectOrg = useCallback((orgId: string) => {
    setCurrentOrgId(orgId);
  }, []);

  const createOrg = useCallback(
    async (input: CreateOrgInput): Promise<Organization> => {
      const response = await api.orgs.create(input);
      const created = response.organization;
      const list = await api.orgs.list().catch(() => ({ organizations: [created] }));
      applyOrgs(list.organizations, created.id);
      return created;
    },
    [applyOrgs],
  );

  const updateOrg = useCallback(
    async (patch: UpdateOrgInput): Promise<Organization> => {
      const orgId = currentOrgIdRef.current;
      if (!orgId) throw new Error("No workspace selected");
      const response = await api.orgs.update(orgId, patch);
      const list = await api.orgs.list().catch(() => null);
      if (list) applyOrgs(list.organizations, orgId);
      else setOrgs((previous) => previous.map((org) => (org.id === orgId ? { ...org, ...response.organization } : org)));
      return response.organization;
    },
    [applyOrgs],
  );

  const currentOrg = useMemo(
    () => orgs.find((org) => org.id === currentOrgId) ?? null,
    [orgs, currentOrgId],
  );

  const value = useMemo<SessionContextValue>(
    () => ({
      ready,
      session,
      user: session?.user ?? null,
      orgs,
      orgsLoading,
      orgsError,
      currentOrg,
      authNotice,
      dismissAuthNotice: () => setAuthNotice(null),
      completeSignIn,
      signOut,
      refreshOrgs,
      selectOrg,
      createOrg,
      updateOrg,
    }),
    [
      ready,
      session,
      orgs,
      orgsLoading,
      orgsError,
      currentOrg,
      authNotice,
      completeSignIn,
      signOut,
      refreshOrgs,
      selectOrg,
      createOrg,
      updateOrg,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside <SessionProvider>");
  return context;
}
