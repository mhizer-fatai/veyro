import { beforeEach, expect, it, vi } from "vitest";

// A stand-in for the browser: it captures the old screen first and calls the page change later.
const page = { path: "/", captured: [] as (() => void)[], heard: {} as Record<string, ((e: object) => void)[]> };
const tell = (type: string) => page.heard[type]?.forEach((run) => run({}));

vi.mock("react-dom", () => ({ flushSync: (run: () => void) => run() }));
vi.mock("react-router", () => ({ useLocation: () => ({ pathname: page.path }), useNavigate: () => (to: string) => { page.path = to; } }));
vi.stubGlobal("matchMedia", () => ({ matches: false }));
vi.stubGlobal("window", { addEventListener: (type: string, run: (e: object) => void) => (page.heard[type] ??= []).push(run) });
vi.stubGlobal("document", {
  documentElement: { dataset: {}, style: { setProperty() {} } },
  querySelector: () => null,
  querySelectorAll: () => [],
  startViewTransition: (change: () => void) => {
    page.captured.push(change);
    return { ready: Promise.resolve(), finished: Promise.resolve(), skipTransition() {} };
  },
});

const { useGo } = await import("../src/ui/motion");

beforeEach(() => {
  page.captured.forEach((change) => change());
  page.path = "/";
  page.captured = [];
});

it("changes the page once the old screen is captured", () => {
  useGo().go("/payslips", "next");
  expect(page.path).toBe("/");
  page.captured[0]!();
  expect(page.path).toBe("/payslips");
});

it.each(["pointerdown", "click"])("a %s makes the waiting change first, so the next page wins", (type) => {
  useGo().go("/payslips", "next");
  tell(type);
  expect(page.path).toBe("/payslips");
  page.path = "/auditors"; // the second tap, which changes the page at once
  page.captured[0]!();
  expect(page.path).toBe("/auditors");
});

it("a newer move replaces one that still waits", () => {
  useGo().go("/payslips", "next");
  useGo().go("/auditors", "next");
  page.captured.forEach((change) => change());
  expect(page.path).toBe("/auditors");
});
