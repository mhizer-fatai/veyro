import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { WagmiProvider } from "wagmi";
import "./index.css";
import { wagmiConfig, zamaConfig } from "./lib/chain";
import { SessionProvider } from "./lib/session";
import { Account } from "./pages/Account";
import { Auditors } from "./pages/Auditors";
import { Funds } from "./pages/Funds";
import { NewRun } from "./pages/NewRun";
import { Payslips } from "./pages/Payslips";
import { Run } from "./pages/Run";
import { Runs } from "./pages/Runs";
import { Shell } from "./ui/Shell";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <ZamaProvider config={zamaConfig}>
          <SessionProvider>
            {/* Screens change in one step, so a transition always sees the finished page. */}
            <BrowserRouter useTransitions={false}>
              <Routes>
                <Route element={<Shell />}>
                  <Route index element={<Runs />} />
                  <Route path="run/:id" element={<Run />} />
                  <Route path="new" element={<NewRun />} />
                  <Route path="payslips" element={<Payslips />} />
                  <Route path="auditors" element={<Auditors />} />
                  <Route path="funds" element={<Funds />} />
                  <Route path="account" element={<Account />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            </BrowserRouter>
          </SessionProvider>
        </ZamaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);
