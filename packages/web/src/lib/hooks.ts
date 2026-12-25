import { useCallback, useEffect, useRef, useState } from "react";

/** Minimal dependency-free hash router: "#/payroll" -> "/payroll". */
export function readHashPath(): string {
  const raw = window.location.hash.replace(/^#/, "");
  if (!raw || raw === "/") return "/";
  return raw.startsWith("/") ? raw : `/${raw}`;
}

export function navigate(path: string): void {
  const target = path.startsWith("/") ? path : `/${path}`;
  if (readHashPath() === target) return;
  window.location.hash = `#${target}`;
}

export function useHashRoute(): { path: string; segments: string[] } {
  const [path, setPath] = useState<string>(() => readHashPath());

  useEffect(() => {
    const onChange = () => {
      setPath(readHashPath());
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  const clean = path.split("?")[0] ?? "/";
  const segments = clean.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  return { path: clean, segments };
}

export interface LoadState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  setData: (value: T | null) => void;
}

/** Runs an async loader whenever deps change, ignoring stale responses. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[], enabled = true): LoadState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    loaderRef
      .current()
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Failed to load data";
        setError(message);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);

  return { data, loading, error, reload, setData };
}

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} — Veyro` : "Veyro — Confidential Payroll & B2B Payments";
  }, [title]);
}

/** Tracks a 0..1 scroll progress for the current window. */
export function useScrolled(threshold = 12): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > threshold);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold]);
  return scrolled;
}
