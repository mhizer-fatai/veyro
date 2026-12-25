import { Component, useEffect, useState, type ReactNode } from "react";
import { navigate, useHashRoute } from "./lib/hooks";
import { SessionProvider, useSession } from "./state/SessionContext";
import { AppShell, homeForRole, isAdminRole } from "./components/AppShell";
import { ToastProvider } from "./components/Modal";
import { WalletModal } from "./components/WalletModal";
import { Button, LoadingBlock, Logo } from "./components/ui";
import { Landing } from "./pages/Landing";
import { Onboarding } from "./pages/Onboarding";
import { Dashboard } from "./pages/Dashboard";
import { PayrollList } from "./pages/PayrollList";
import { PayrollDetail } from "./pages/PayrollDetail";
import { InvoicesList } from "./pages/InvoicesList";
import { InvoiceDetail } from "./pages/InvoiceDetail";
import { Employees } from "./pages/Employees";
import { Vendors } from "./pages/Vendors";
import { Approvals } from "./pages/Approvals";
import { Team } from "./pages/Team";
import { Compliance } from "./pages/Compliance";
import { AuditLog } from "./pages/AuditLog";
import { GasStation } from "./pages/GasStation";
import { Settings } from "./pages/Settings";
import { WorkerPortal } from "./pages/WorkerPortal";
import { VendorPortal } from "./pages/VendorPortal";
import { AuditorConsole } from "./pages/AuditorConsole";

function Splash({ label = "Loading Veyro…" }: { label?: string }) {
  return (
    <div className="splash" role="status" aria-live="polite">
      <div className="splash__inner">
        <Logo size={38} />
        <span className="spinner splash__spinner" aria-hidden="true" />
        <p>{label}</p>
      </div>
    </div>
  );
}

function Redirect({ to, inline = false }: { to: string; inline?: boolean }) {
  useEffect(() => {
    navigate(to);
  }, [to]);
  return inline ? <LoadingBlock label="Opening…" /> : <Splash label="Taking you to your workspace…" />;
}

function resolvePage(role: string, path: string, segments: string[]): ReactNode | null {
  const detailId = segments[1];

  if (isAdminRole(role)) {
    switch (segments[0]) {
      case "dashboard":
        return path === "/dashboard" ? <Dashboard /> : null;
      case "payroll":
        if (!detailId) return <PayrollList />;
        return segments.length === 2 ? <PayrollDetail runId={detailId} /> : null;
      case "invoices":
        if (!detailId) return <InvoicesList />;
        return segments.length === 2 ? <InvoiceDetail invoiceId={detailId} /> : null;
      case "employees":
        return path === "/employees" ? <Employees /> : null;
      case "vendors":
        return path === "/vendors" ? <Vendors /> : null;
      case "approvals":
        return path === "/approvals" ? <Approvals /> : null;
      case "team":
        return path === "/team" ? <Team /> : null;
      case "compliance":
        return path === "/compliance" ? <Compliance /> : null;
      case "audit":
        return path === "/audit" ? <AuditLog /> : null;
      case "gas":
        return path === "/gas" ? <GasStation /> : null;
      case "settings":
        return path === "/settings" ? <Settings /> : null;
      default:
        return null;
    }
  }

  if (role === "WORKER") {
    if (path === "/me") return <WorkerPortal tab="payslips" />;
    if (path === "/me/disclosures") return <WorkerPortal tab="disclosures" />;
    return null;
  }

  if (role === "VENDOR") {
    if (path === "/my-invoices") return <VendorPortal tab="invoices" />;
    if (path === "/me/disclosures") return <VendorPortal tab="disclosures" />;
    return null;
  }

  if (role === "AUDITOR") {
    return path === "/auditor" ? <AuditorConsole /> : null;
  }

  return null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="panel">
          <div className="empty">
            <div className="empty__icon" aria-hidden="true">
              <Logo size={30} showWordmark={false} />
            </div>
            <h3 className="empty__title">Something went off-script</h3>
            <p className="empty__desc">
              This screen hit an unexpected error. Your wallet session is safe — reload the page or go back to your
              workspace.
            </p>
            <div className="empty__action">
              <Button
                variant="secondary"
                size="sm"
                icon="refresh"
                onClick={() => {
                  this.setState({ error: null });
                  navigate("/dashboard");
                }}
              >
                Back to dashboard
              </Button>
              <Button variant="primary" size="sm" icon="refresh" onClick={() => window.location.reload()}>
                Reload
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppRoutes() {
  const { ready, session, orgs, orgsLoading, currentOrg, authNotice, completeSignIn } = useSession();
  const { segments } = useHashRoute();
  const path = `/${segments.join("/")}` || "/";
  const [walletOpen, setWalletOpen] = useState(false);

  if (!ready) return <Splash />;

  if (!session) {
    return (
      <>
        <Landing onConnect={() => setWalletOpen(true)} notice={authNotice} />
        <WalletModal
          open={walletOpen}
          onClose={() => setWalletOpen(false)}
          notice={authNotice}
          onSignedIn={async (result, kind) => {
            await completeSignIn(result, kind);
            navigate("/");
          }}
        />
      </>
    );
  }

  if (orgsLoading && orgs.length === 0) {
    return <Splash label="Loading your workspaces…" />;
  }

  // No workspace yet → guided onboarding. Existing owners can revisit `#/onboarding` to add people / attach contracts.
  if (orgs.length === 0 || path === "/onboarding") {
    return <Onboarding />;
  }

  if (!currentOrg) {
    return <Splash label="Opening your workspace…" />;
  }

  const role = currentOrg.role;
  const home = homeForRole(role);

  if (path === "/") {
    return <Redirect to={home} />;
  }

  const page = resolvePage(role, path, segments);

  return (
    <AppShell path={path} role={role}>
      <ErrorBoundary key={`${currentOrg.id}:${path}`}>
        <div className="page" key={`${currentOrg.id}:${path}`}>
          {page ?? <Redirect to={home} inline />}
        </div>
      </ErrorBoundary>
    </AppShell>
  );
}

export function App() {
  return (
    <SessionProvider>
      <ToastProvider>
        <AppRoutes />
      </ToastProvider>
    </SessionProvider>
  );
}
