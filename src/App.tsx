import React, { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { SignInScreen } from './components/auth/SignInScreen';
import { AppShell, type NavTab } from './components/layout/AppShell';
import { OfflineIndicator } from './components/layout/PWAInstallButton';
import { AiGovernanceModule } from './components/modules/AiGovernanceModule';
import { ArchitectureModule } from './components/modules/ArchitectureModule';
import { AuditLogsModule } from './components/modules/AuditLogsModule';
import { OrganizationsModule } from './components/modules/OrganizationsModule';
import { OverviewModule } from './components/modules/OverviewModule';
import { SubscriptionsModule } from './components/modules/SubscriptionsModule';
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

const OmniFlowAppContent: React.FC = () => {
  const { firebaseUser, memberships, loading } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>('overview');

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
    <AppShell activeTab={activeTab} onSelectTab={setActiveTab}>
      {activeTab === 'overview' && (
        <OverviewModule onNavigate={(tab) => setActiveTab(tab as NavTab)} />
      )}
      {activeTab === 'organizations' && <OrganizationsModule />}
      {activeTab === 'team' && <TeamAccessModule />}
      {activeTab === 'subscriptions' && <SubscriptionsModule />}
      {activeTab === 'ai-governance' && <AiGovernanceModule />}
      {activeTab === 'audit' && <AuditLogsModule />}
      {activeTab === 'architecture' && <ArchitectureModule />}
    </AppShell>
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
