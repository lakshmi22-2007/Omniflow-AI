import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  Building2,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  CreditCard,
  FileClock,
  FileDown,
  FlaskConical,
  FolderTree,
  LayoutDashboard,
  Layers,
  LogOut,
  Menu,
  MessageSquare,
  Microscope,
  Moon,
  Package,
  QrCode,
  ScanBarcode,
  Sparkles,
  Stethoscope,
  Sun,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { PWAInstallButton } from './PWAInstallButton';

export type NavTab =
  | 'overview'
  | 'pos'
  | 'catalog'
  | 'expiry'
  | 'adjustments'
  | 'categories'
  | 'suppliers'
  | 'loyalty'
  | 'experiments'
  | 'clinic-appointments'
  | 'clinic-queue'
  | 'self-checkin'
  | 'lab-orders'
  | 'reports'
  | 'organizations'
  | 'team'
  | 'subscriptions'
  | 'audit'
  | 'ai-governance'
  | 'architecture';

interface AppShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenChat?: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  onOpenChat,
  children,
}) => {
  const {
    sessionUser,
    memberships,
    activeMembership,
    activeTenantId,
    setActiveTenantId,
    roleDefinitions,
    previewRole,
    setPreviewRole,
    signOut,
  } = useAuth();
  const { theme, toggleTheme, locale, setLocale, t } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isGroceryCapable = activeMembership?.industry !== 'clinic';
  const { data: lowStockData } = useQuery({
    queryKey: ['grocery-low-stock-alerts', activeTenantId],
    queryFn: () =>
      apiRequest<{ count: number; outOfStockCount: number }>('/api/grocery/alerts/low-stock', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId && isGroceryCapable),
    staleTime: 30_000,
  });

  const lowStockCount = lowStockData?.count ?? 0;
  const outOfStockCount = lowStockData?.outOfStockCount ?? 0;

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: t('navOverview'), icon: LayoutDashboard },
    { id: 'pos', label: t('navPos'), icon: ScanBarcode },
    { id: 'catalog', label: t('navProductCatalog'), icon: Package },
    { id: 'expiry', label: t('navBatchExpiry'), icon: CalendarClock },
    { id: 'adjustments', label: t('navStockAdjustments'), icon: ClipboardCheck },
    { id: 'categories', label: t('navCategories'), icon: FolderTree },
    { id: 'suppliers', label: t('navSuppliers'), icon: Truck },
    { id: 'loyalty', label: t('navLoyalty'), icon: Award },
    { id: 'experiments', label: t('navMarketingExperiments'), icon: FlaskConical },
    { id: 'clinic-appointments', label: t('navClinicAppointments'), icon: CalendarDays },
    { id: 'clinic-queue', label: t('navClinicQueue'), icon: Stethoscope },
    { id: 'self-checkin', label: t('navSelfCheckin'), icon: QrCode },
    { id: 'lab-orders', label: t('navLabOrders'), icon: Microscope },
    { id: 'reports', label: t('navReports'), icon: FileDown },
    { id: 'organizations', label: t('navOrganizations'), icon: Building2 },
    { id: 'team', label: t('navTeam'), icon: Users },
    { id: 'subscriptions', label: t('navSubscriptions'), icon: CreditCard },
    { id: 'ai-governance', label: t('navAiGovernance'), icon: Sparkles },
    { id: 'audit', label: t('navAudit'), icon: FileClock },
    { id: 'architecture', label: t('navArchitecture'), icon: Layers },
  ];

  const activeNavLabel = navItems.find((n) => n.id === activeTab)?.label ?? t('navOverview');

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
          OmniFlow AI
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tenant & Role Switchers */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            {t('activeOrg')}
          </label>
          <select
            value={activeTenantId ?? ''}
            onChange={(e) => setActiveTenantId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            {memberships.map((m) => (
              <option key={m.tenantId} value={m.tenantId}>
                {m.organizationName} ({m.industry})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
            {t('roleView')}
          </label>
          <select
            value={previewRole ?? activeMembership?.role ?? 'business_owner'}
            onChange={(e) => setPreviewRole(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            {Object.values(roleDefinitions).map((r) => (
              <option key={r.id} value={r.id}>
                {locale === 'ta' ? r.labelTa : r.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Primary navigation */}
      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium transition-colors text-left cursor-pointer ${
                isActive
                  ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate flex-1">{item.label}</span>
              {item.id === 'catalog' && lowStockCount > 0 && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums shrink-0 ${
                    outOfStockCount > 0
                      ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800/80 dark:bg-red-950/70 dark:text-red-300'
                      : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800/80 dark:bg-amber-950/70 dark:text-amber-300'
                  }`}
                  title={`${lowStockCount} item${lowStockCount === 1 ? '' : 's'} below stock threshold`}
                >
                  <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                  <span>{lowStockCount}</span>
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Account Footer */}
      <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            {sessionUser?.fullName}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {sessionUser?.email}
          </div>
        </div>
        <button
          type="button"
          onClick={signOut}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>{t('signOut')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar (260px) */}
      <aside className="hidden lg:block w-[260px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-[270px] max-w-[85vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 h-full z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar with contextual breadcrumb + concise utility actions */}
        <header className="sticky top-0 z-30 h-16 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="hidden sm:inline truncate max-w-[180px]">
                {activeMembership?.organizationName}
              </span>
              <span className="hidden sm:inline">/</span>
              <span className="font-medium text-slate-900 dark:text-white truncate">
                {activeNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenChat && (
              <button
                type="button"
                onClick={onOpenChat}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 dark:border-teal-800/80 bg-teal-50/70 dark:bg-teal-950/50 px-2.5 py-1.5 text-xs font-medium text-teal-800 dark:text-teal-300 hover:bg-teal-100/70 dark:hover:bg-teal-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">{t('aiAssistant')}</span>
              </button>
            )}

            <PWAInstallButton />

            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'ta' : 'en')}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Toggle English / Tamil"
            >
              {locale === 'en' ? 'தமிழ்' : 'English'}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {children}
        </main>
      </div>
    </div>
  );
};
