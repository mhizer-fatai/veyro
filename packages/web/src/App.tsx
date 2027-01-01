import { PrivyProvider } from "@privy-io/react-auth";
import { WagmiProvider as PrivyWagmiProvider } from "@privy-io/wagmi";
import { QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router";
import { WagmiProvider } from "wagmi";
import { SideProvider, SignInProvider } from "./lib/account";
import { CACHE_MAX_AGE, CACHE_VERSION, createCachePersister, shouldPersistQuery } from "./lib/cache";
import { wagmiConfig, zamaConfig } from "./lib/chain";
import { PrivyWalletProvider } from "./lib/gasless";
import { PRIVY_APP_ID, PRIVY_LOGIN, privyConfig } from "./lib/privy";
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

// Data that rarely changes (directories, records, contract reads) stays fresh for half a minute,
// and public queries survive a reload in localStorage (see lib/cache.ts). A confirmed transaction
// invalidates every active query. gcTime must be at least the saved cache's lifetime, or React
// Query would drop a query from memory before the persister can write it.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, gcTime: CACHE_MAX_AGE } },
});
const cachePersister = createCachePersister();

/** Wallet connection: through Privy (passkey or wallet, passkey fees sponsored) when an app ID is set, otherwise browser wallets only. */
function WalletProvider({ children }: { children: ReactNode }) {
  if (!PRIVY_LOGIN) return <WagmiProvider config={wagmiConfig}>{children}</WagmiProvider>;
  return (
    <PrivyProvider appId={PRIVY_APP_ID} config={privyConfig}>
      <PrivyWagmiProvider config={wagmiConfig}>{children}</PrivyWagmiProvider>
    </PrivyProvider>
  );
}

/** The app, under /app. It brings the wallet and encryption code, so the landing page loads it separately. */
export default function App() {
  return (
    <WalletProvider>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister: cachePersister,
          maxAge: CACHE_MAX_AGE,
          buster: CACHE_VERSION,
          dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
        }}
      >
        <ZamaProvider config={zamaConfig}>
          <WalletActions>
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
          </WalletActions>
        </ZamaProvider>
      </PersistQueryClientProvider>
    </WalletProvider>
  );
}

/** Privy's login, logout and sponsored writes, when Privy is in use. */
function WalletActions({ children }: { children: ReactNode }) {
  return PRIVY_LOGIN ? <PrivyWalletProvider>{children}</PrivyWalletProvider> : <>{children}</>;
}
