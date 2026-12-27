import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import { Navigate, Route, Routes } from "react-router";
import { WagmiProvider } from "wagmi";
import { SideProvider, SignInProvider } from "./lib/account";
import { wagmiConfig, zamaConfig } from "./lib/chain";
import { SessionProvider } from "./lib/session";
import { VaultsProvider } from "./lib/vaults";
import { Bill } from "./pages/Bill";
import { Bills } from "./pages/Bills";
import { Employees } from "./pages/Employees";
import { Funds } from "./pages/Funds";
import { GetPaid } from "./pages/GetPaid";
import { Home } from "./pages/Dashboard";
import { NewBill } from "./pages/NewBill";
import { NewRun } from "./pages/NewRun";
import { Payroll } from "./pages/Runs";
import { Run } from "./pages/Run";
import { Settings } from "./pages/Settings";
import { Start } from "./pages/Start";
import { Suppliers } from "./pages/Suppliers";
import { AskProvider } from "./ui/Ask";
import { Only, Pays, Shell } from "./ui/Shell";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });

/** The app, under /app. It brings the wallet and encryption code, so the landing page loads it separately. */
export default function App() {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <ZamaProvider config={zamaConfig}>
          <SignInProvider>
            <SideProvider>
              <VaultsProvider>
                <SessionProvider>
                  <AskProvider>
                    <Routes>
                      <Route path="start" element={<Start />} />
                      <Route element={<Shell />}>
                        <Route index element={<Home />} />
                        <Route path="run/:id" element={<Run />} />
                        <Route path="bills/:id" element={<Bill />} />
                        <Route path="settings" element={<Settings />} />
                        <Route element={<Only side="business" />}>
                          <Route path="get-paid" element={<GetPaid />} />
                          <Route path="employees" element={<Employees />} />
                          <Route path="suppliers" element={<Suppliers />} />
                          <Route element={<Pays pot="payroll" />}>
                            <Route path="payroll" element={<Payroll />} />
                            <Route path="new" element={<NewRun />} />
                          </Route>
                          <Route element={<Pays pot="bills" />}>
                            <Route path="bills" element={<Bills />} />
                            <Route path="bills/new" element={<NewBill />} />
                          </Route>
                          <Route element={<Pays />}><Route path="funds" element={<Funds />} /></Route>
                        </Route>
                        <Route path="*" element={<Navigate to="/app" replace />} />
                      </Route>
                    </Routes>
                  </AskProvider>
                </SessionProvider>
              </VaultsProvider>
            </SideProvider>
          </SignInProvider>
        </ZamaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
