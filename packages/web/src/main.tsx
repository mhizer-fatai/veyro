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
