import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import { Navigate, Route, Routes } from "react-router";
import { WagmiProvider } from "wagmi";
import { hasServer } from "./lib/api";
import { wagmiConfig, zamaConfig } from "./lib/chain";
import { SignInProvider } from "./lib/company";
import { SessionProvider } from "./lib/session";
import { Account } from "./pages/Account";
import { Activity } from "./pages/Activity";
import { Auditors } from "./pages/Auditors";
import { Dashboard } from "./pages/Dashboard";
import { Funds } from "./pages/Funds";
import { Invoice } from "./pages/Invoice";
import { Invoices } from "./pages/Invoices";
import { NewInvoice } from "./pages/NewInvoice";
import { NewRun } from "./pages/NewRun";
import { Payslips } from "./pages/Payslips";
import { People, Vendors } from "./pages/People";
import { Payroll } from "./pages/Runs";
import { Run } from "./pages/Run";
import { Team } from "./pages/Team";
import { Shell } from "./ui/Shell";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });

/** The payroll app, under /app. It brings the wallet and encryption code, so the landing page loads it separately. */
export default function App() {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <ZamaProvider config={zamaConfig}>
          <SessionProvider>
            <SignInProvider>
              <Routes>
                <Route element={<Shell />}>
                  <Route index element={<Dashboard />} />
                  <Route path="payroll" element={<Payroll />} />
                  <Route path="run/:id" element={<Run />} />
                  <Route path="new" element={<NewRun />} />
                  <Route path="invoices" element={<Invoices />} />
                  <Route path="invoices/new" element={<NewInvoice />} />
                  <Route path="invoices/:id" element={<Invoice />} />
                  <Route path="activity" element={<Activity />} />
                  <Route path="payslips" element={<Payslips />} />
                  <Route path="auditors" element={<Auditors />} />
                  <Route path="funds" element={<Funds />} />
                  <Route path="account" element={<Account />} />
                  {hasServer && <Route path="people" element={<People />} />}
                  {hasServer && <Route path="vendors" element={<Vendors />} />}
                  {hasServer && <Route path="team" element={<Team />} />}
                  <Route path="*" element={<Navigate to="/app" replace />} />
                </Route>
              </Routes>
            </SignInProvider>
          </SessionProvider>
        </ZamaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
