import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import "./index.css";
import { app, loadApp } from "./lib/load";
import { Landing } from "./pages/Landing";

const Later = lazy(loadApp);
/** The landing page fetches the app before it opens it, so a transition finds the finished screen. A direct link waits here. */
function Payroll() {
  return app ? <app.default /> : <Suspense><Later /></Suspense>;
}

// In production a small service worker (public/sw.js) keeps the app shell on the device: the
// second visit opens at once and the app still opens when the network drops. It never caches API
// or chain calls. Development skips it so hot reload stays untouched.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Screens change in one step, so a transition always sees the finished page. */}
    <BrowserRouter useTransitions={false}>
      <Routes>
        <Route index element={<Landing />} />
        <Route path="app/*" element={<Payroll />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
