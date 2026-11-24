import React, { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { SignInScreen } from './components/auth/SignInScreen';
import { OmniFlowChatDrawer, type ChatPersonaRole } from './components/chat/OmniFlowChatDrawer';
import { AppShell, type NavTab } from './components/layout/AppShell';
import { OfflineIndicator } from './components/layout/PWAInstallButton';
import { AiGovernanceModule } from './components/modules/AiGovernanceModule';
import { ArchitectureModule } from './components/modules/ArchitectureModule';
import { AuditLogsModule } from './components/modules/AuditLogsModule';
import { BatchExpiryDashboard } from './components/modules/BatchExpiryDashboard';
import { CategoriesModule } from './components/modules/CategoriesModule';
import { ClinicAppointmentsModule } from './components/modules/ClinicAppointmentsModule';
import { ClinicQueueModule } from './components/modules/ClinicQueueModule';
import { LabOrdersModule } from './components/modules/LabOrdersModule';
import { LoyaltyProgramModule } from './components/modules/LoyaltyProgramModule';
import { MarketingExperimentModule } from './components/modules/MarketingExperimentModule';
import { OrganizationsModule } from './components/modules/OrganizationsModule';
import { OverviewModule } from './components/modules/OverviewModule';
import { PatientCheckinPortal } from './components/modules/PatientCheckinPortal';
import { PatientSelfCheckinModule } from './components/modules/PatientSelfCheckinModule';
import { PosModule } from './components/modules/PosModule';
import { ProductCatalogModule } from './components/modules/ProductCatalogModule';
import { ReportsModule } from './components/modules/ReportsModule';
import { StockAdjustmentModule } from './components/modules/StockAdjustmentModule';
import { SubscriptionsModule } from './components/modules/SubscriptionsModule';
import { SuppliersModule } from './components/modules/SuppliersModule';
import { TeamAccessModule } from './components/modules/TeamAccessModule';
import { OnboardingView } from './components/onboarding/OnboardingView';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      retry: 1,
    },
  },
});

function readStandaloneKioskParam(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('checkin') ?? params.get('kiosk');
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.length >= 6 ? cleaned : null;
}

const OmniFlowAppContent: React.FC = () => {
  const { firebaseUser, memberships, loading } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [chatOpen, setChatOpen] = useState(false);
  const [chatDefaultRole, setChatDefaultRole] = useState<ChatPersonaRole>('inventory_auditor');
  const [standaloneKioskCode, setStandaloneKioskCode] = useState<string | null>(() =>
    readStandaloneKioskParam(),
  );

  if (standaloneKioskCode) {
    return (
      <PatientCheckinPortal
        standalone
        initialKioskCode={standaloneKioskCode}
        onExitStandalone={() => {
          setStandaloneKioskCode(null);
          if (typeof window !== 'undefined') {
            const url = new URL(window.location.href);
            url.searchParams.delete('checkin');
            url.searchParams.delete('kiosk');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          }
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            OmniFlow AI
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Initializing multi-tenant session...
          </p>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return <SignInScreen />;
  }

  if (memberships.length === 0) {
    return <OnboardingView />;
  }

  return (
    <>
      <AppShell
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenChat={() => setChatOpen(true)}
      >
        {activeTab === 'overview' && (
          <OverviewModule onNavigate={(tab) => setActiveTab(tab as NavTab)} />
        )}
        {activeTab === 'pos' && <PosModule />}
        {activeTab === 'catalog' && <ProductCatalogModule />}
        {activeTab === 'expiry' && (
          <BatchExpiryDashboard onNavigateWriteOff={() => setActiveTab('adjustments')} />
        )}
        {activeTab === 'adjustments' && (
          <StockAdjustmentModule
            onOpenAuditChat={() => {
              setChatDefaultRole('inventory_auditor');
              setChatOpen(true);
            }}
          />
        )}
        {activeTab === 'categories' && <CategoriesModule />}
        {activeTab === 'suppliers' && <SuppliersModule />}
        {activeTab === 'loyalty' && <LoyaltyProgramModule />}
        {activeTab === 'experiments' && <MarketingExperimentModule />}
        {activeTab === 'clinic-appointments' && <ClinicAppointmentsModule />}
        {activeTab === 'clinic-queue' && <ClinicQueueModule />}
        {activeTab === 'self-checkin' && <PatientSelfCheckinModule />}
        {activeTab === 'lab-orders' && <LabOrdersModule />}
        {activeTab === 'reports' && <ReportsModule />}
        {activeTab === 'organizations' && <OrganizationsModule />}
        {activeTab === 'team' && <TeamAccessModule />}
        {activeTab === 'subscriptions' && <SubscriptionsModule />}
        {activeTab === 'ai-governance' && <AiGovernanceModule />}
        {activeTab === 'audit' && <AuditLogsModule />}
        {activeTab === 'architecture' && <ArchitectureModule />}
      </AppShell>

      <OmniFlowChatDrawer
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        defaultRole={chatDefaultRole}
      />
    </>
  );
};

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <OmniFlowAppContent />
          <OfflineIndicator />
          <Toaster position="bottom-right" richColors closeButton />
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
