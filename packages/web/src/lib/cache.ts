import type { Query } from "@tanstack/react-query";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { Persister } from "@tanstack/react-query-persist-client";

/** Bump when the shape of a cached query changes: saved caches from older versions are thrown away. */
export const CACHE_VERSION = "veyro-cache-v2";
/** How long a saved cache may be restored on a later visit. Each query is still refetched in the background as usual. */
export const CACHE_MAX_AGE = 24 * 60 * 60 * 1000;
/** Where the public query cache is kept between visits. */
export const CACHE_KEY = "veyro.query-cache";

/** Queries whose data is a plain contract read (statuses, addresses, handles, permissions). */
const CHAIN_READS = new Set(["readContract", "readContracts", "balance"]);

/**
 * Which queries are kept in the browser between visits.
 *
 * Only plain contract reads: public statuses, addresses, handles and permissions.
 * Company profile/directory/record queries stay in memory because they contain
 * names, emails, departments, invoice numbers, due dates and other metadata.
 * The Zama SDK's queries, log scans, catch-up posts and Gas Station status also
 * stay out of persisted storage.
 */
export function isPersistedQuery(queryKey: readonly unknown[]): boolean {
  const [first] = queryKey;
  return typeof first === "string" && CHAIN_READS.has(first);
}

/** Removes persisted query/activity data. Called on sign-out and wallet change. */
export function clearPersistedCache(storage: Storage | undefined = cacheStorage()): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key === CACHE_KEY || key?.startsWith("veyro.activity.")) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Private browsing / disabled storage: there is nothing durable to clear.
  }
}

/** A query is saved only when it succeeded and carries data. */
export function shouldPersistQuery(query: Query): boolean {
  return query.state.status === "success" && query.state.data !== undefined && isPersistedQuery(query.queryKey);
}

/**
 * JSON for the cached query data. Two things that data holds here and JSON cannot:
 * bigint (contract reads such as balances and timestamps) and Map (the records lists).
 */
export function serializeCache(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === "bigint") return { $veyro: "bigint", value: item.toString() };
    if (item instanceof Map) return { $veyro: "map", value: [...item] };
    return item;
  });
}

export function deserializeCache(text: string): unknown {
  return JSON.parse(text, (_key, item: unknown) => {
    if (item && typeof item === "object" && "$veyro" in item) {
      const tagged = item as { $veyro?: unknown; value?: unknown };
      if (tagged.$veyro === "bigint" && typeof tagged.value === "string") return BigInt(tagged.value);
      if (tagged.$veyro === "map" && Array.isArray(tagged.value)) return new Map(tagged.value as [unknown, unknown][]);
    }
    return item;
  });
}

/** Browser storage, or undefined when the browser does not allow it (private mode, disabled storage). */
export function cacheStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/** Persists the query cache in localStorage. Saves are throttled; the storage calls resolve at once. */
export function createCachePersister(storage: Storage | undefined = cacheStorage()): Persister {
  return createAsyncStoragePersister({
    storage,
    key: CACHE_KEY,
    throttleTime: 800,
    serialize: serializeCache,
    deserialize: (text) => deserializeCache(text) as ReturnType<typeof JSON.parse>,
  });
}
