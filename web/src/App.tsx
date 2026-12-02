import { lazy, Suspense, useEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SettingsProvider, useSettings } from './context/SettingsContext';
import { SocketProvider } from './context/SocketContext';
import { KeyboardProvider } from './context/KeyboardContext';
import { LiveOrdersProvider } from './context/LiveOrdersContext';
import { CashierProvider } from './context/CashierContext';
import { NotificationProvider } from './context/NotificationContext';
import { AppLayout } from './components/layout/AppLayout';
import { Spinner } from './components/ui/Spinner';
// Critical path — always bundled (login + dashboard render on first load)
import { LoginPage }            from './pages/LoginPage';
import { RegisterPage }         from './pages/RegisterPage';
import { RegisterSuccessPage }  from './pages/RegisterSuccessPage';
import { SupportPage }          from './pages/SupportPage';
import { SuperAdminLoginPage }  from './pages/super-admin/SuperAdminLoginPage';
import { SuperAdminRoute }      from './components/SuperAdminRoute';
import { SuperAdminLayout }     from './components/layout/SuperAdminLayout';
// SA pages — lazy-loaded so they are excluded from the critical-path bundle.
// Hotel staff never navigate to /super-admin, so these modules are dead weight
// on the initial parse unless explicitly routed to.
const HotelsPage            = lazy(() => import('./pages/super-admin/HotelsPage').then(m => ({ default: m.HotelsPage })));
const HotelDetailPage       = lazy(() => import('./pages/super-admin/HotelDetailPage').then(m => ({ default: m.HotelDetailPage })));
const SADashboardPage       = lazy(() => import('./pages/super-admin/SADashboardPage').then(m => ({ default: m.SADashboardPage })));
const LiveMonitoringPage    = lazy(() => import('./pages/super-admin/LiveMonitoringPage').then(m => ({ default: m.LiveMonitoringPage })));
const SystemHealthPage      = lazy(() => import('./pages/super-admin/SystemHealthPage').then(m => ({ default: m.SystemHealthPage })));
const VersionManagementPage = lazy(() => import('./pages/super-admin/VersionManagementPage').then(m => ({ default: m.VersionManagementPage })));
const SANotificationsPage   = lazy(() => import('./pages/super-admin/SANotificationsPage').then(m => ({ default: m.SANotificationsPage })));
const BroadcastCenterPage   = lazy(() => import('./pages/super-admin/BroadcastCenterPage').then(m => ({ default: m.BroadcastCenterPage })));
const HotelAnalyticsPage    = lazy(() => import('./pages/super-admin/HotelAnalyticsPage').then(m => ({ default: m.HotelAnalyticsPage })));
const HotelHealthPage       = lazy(() => import('./pages/super-admin/HotelHealthPage').then(m => ({ default: m.HotelHealthPage })));
const AggregatorDashboardPage  = lazy(() => import('./pages/super-admin/AggregatorDashboardPage').then(m => ({ default: m.AggregatorDashboardPage })));
const AggregatorHotelsPage     = lazy(() => import('./pages/super-admin/AggregatorHotelsPage').then(m => ({ default: m.AggregatorHotelsPage })));
const AggregatorMonitorPage    = lazy(() => import('./pages/super-admin/AggregatorMonitorPage').then(m => ({ default: m.AggregatorMonitorPage })));
const AggregatorOrdersPage     = lazy(() => import('./pages/super-admin/AggregatorOrdersPage').then(m => ({ default: m.AggregatorOrdersPage })));
const AggregatorAnalyticsPage  = lazy(() => import('./pages/super-admin/AggregatorAnalyticsPage').then(m => ({ default: m.AggregatorAnalyticsPage })));
const AggregatorWebhooksPage   = lazy(() => import('./pages/super-admin/AggregatorWebhooksPage').then(m => ({ default: m.AggregatorWebhooksPage })));
const AggregatorSettingsPage   = lazy(() => import('./pages/super-admin/AggregatorSettingsPage').then(m => ({ default: m.AggregatorSettingsPage })));
const AggregatorAuditPage      = lazy(() => import('./pages/super-admin/AggregatorAuditPage').then(m => ({ default: m.AggregatorAuditPage })));
const AggregatorReportsPage    = lazy(() => import('./pages/super-admin/AggregatorReportsPage').then(m => ({ default: m.AggregatorReportsPage })));
const LeadsDashboardPage    = lazy(() => import('./pages/super-admin/LeadsDashboardPage').then(m => ({ default: m.LeadsDashboardPage })));
const LeadsPage             = lazy(() => import('./pages/super-admin/LeadsPage').then(m => ({ default: m.LeadsPage })));
const DemoRequestsPage      = lazy(() => import('./pages/super-admin/DemoRequestsPage').then(m => ({ default: m.DemoRequestsPage })));
const FollowUpsPage         = lazy(() => import('./pages/super-admin/FollowUpsPage').then(m => ({ default: m.FollowUpsPage })));
const LeadDetailPage        = lazy(() => import('./pages/super-admin/LeadDetailPage').then(m => ({ default: m.LeadDetailPage })));
const LeadPipelinePage         = lazy(() => import('./pages/super-admin/LeadPipelinePage').then(m => ({ default: m.LeadPipelinePage })));
const SATicketsPage           = lazy(() => import('./pages/super-admin/SATicketsPage').then(m => ({ default: m.SATicketsPage })));
const SaasSubscriptionsPage    = lazy(() => import('./pages/super-admin/SaasSubscriptionsPage').then(m => ({ default: m.SaasSubscriptionsPage })));
import { SubscriptionExpiredPage } from './pages/SubscriptionExpiredPage';
const SubscriptionPage         = lazy(() => import('./pages/SubscriptionPage').then(m => ({ default: m.SubscriptionPage })));
import { DashboardPage } from './pages/DashboardPage';
import { TablesPage } from './pages/TablesPage';
import { KitchenPage } from './pages/KitchenPage';
import { KitchenStockPage } from './pages/KitchenStockPage';
import { CashierPage } from './pages/CashierPage';
import { CustomerDisplayPage } from './pages/CustomerDisplayPage';
// Heavy pages — code-split to reduce initial JS parse time
const HelpPage         = lazy(() => import('./pages/HelpPage').then(m => ({ default: m.HelpPage })));
const OrdersPage       = lazy(() => import('./pages/OrdersPage').then(m => ({ default: m.OrdersPage })));
const ProductsPage     = lazy(() => import('./pages/ProductsPage').then(m => ({ default: m.ProductsPage })));
const InventoryPage              = lazy(() => import('./pages/InventoryPage').then(m => ({ default: m.InventoryPage })));
const InventoryIntelligencePage  = lazy(() => import('./pages/InventoryIntelligencePage').then(m => ({ default: m.InventoryIntelligencePage })));
const PaymentSettingsPage        = lazy(() => import('./pages/PaymentSettingsPage').then(m => ({ default: m.PaymentSettingsPage })));
const CustomersPage    = lazy(() => import('./pages/CustomersPage').then(m => ({ default: m.CustomersPage })));
const CampaignsPage    = lazy(() => import('./pages/CampaignsPage').then(m => ({ default: m.CampaignsPage })));
const ReportsPage      = lazy(() => import('./pages/ReportsPage').then(m => ({ default: m.ReportsPage })));
const SettingsPage     = lazy(() => import('./pages/SettingsPage').then(m => ({ default: m.SettingsPage })));
const ReservationsPage = lazy(() => import('./pages/ReservationsPage').then(m => ({ default: m.ReservationsPage })));
const OnlineOrdersPage = lazy(() => import('./pages/OnlineOrdersPage').then(m => ({ default: m.OnlineOrdersPage })));
const IntegrationsPage = lazy(() => import('./pages/IntegrationsPage').then(m => ({ default: m.IntegrationsPage })));
const MenuSyncPage          = lazy(() => import('./pages/MenuSyncPage').then(m => ({ default: m.MenuSyncPage })));
const ModifierGroupsPage    = lazy(() => import('./pages/ModifierGroupsPage').then(m => ({ default: m.ModifierGroupsPage })));
const VendorsPage           = lazy(() => import('./pages/VendorsPage').then(m => ({ default: m.VendorsPage })));
const PurchaseOrdersPage    = lazy(() => import('./pages/PurchaseOrdersPage').then(m => ({ default: m.PurchaseOrdersPage })));
const GRNPage               = lazy(() => import('./pages/GRNPage').then(m => ({ default: m.GRNPage })));
const VendorLedgerPage      = lazy(() => import('./pages/VendorLedgerPage').then(m => ({ default: m.VendorLedgerPage })));
const VendorReturnsPage     = lazy(() => import('./pages/VendorReturnsPage').then(m => ({ default: m.VendorReturnsPage })));
const PurchaseInvoicesPage  = lazy(() => import('./pages/PurchaseInvoicesPage').then(m => ({ default: m.PurchaseInvoicesPage })));
const CouponsPage           = lazy(() => import('./pages/CouponsPage').then(m => ({ default: m.CouponsPage })));
const GiftVouchersPage      = lazy(() => import('./pages/GiftVouchersPage').then(m => ({ default: m.GiftVouchersPage })));
const AuditLogsPage         = lazy(() => import('./pages/AuditLogsPage').then(m => ({ default: m.AuditLogsPage })));
const AIMenuImportPage      = lazy(() => import('./pages/AIMenuImportPage').then(m => ({ default: m.AIMenuImportPage })));
// AI Platform pages — admin only, code-split
const AIDashboardPage       = lazy(() => import('./pages/ai/AIDashboardPage').then(m => ({ default: m.AIDashboardPage })));
const MorningBriefPage      = lazy(() => import('./pages/ai/MorningBriefPage').then(m => ({ default: m.MorningBriefPage })));
const AIReportsPage         = lazy(() => import('./pages/ai/AIReportsPage').then(m => ({ default: m.AIReportsPage })));
const AIChatPage            = lazy(() => import('./pages/ai/AIChatPage').then(m => ({ default: m.AIChatPage })));
const ForecastPage          = lazy(() => import('./pages/ai/ForecastPage').then(m => ({ default: m.ForecastPage })));
const AlertsPage            = lazy(() => import('./pages/ai/AlertsPage').then(m => ({ default: m.AlertsPage })));
const RecommendationsPage   = lazy(() => import('./pages/ai/RecommendationsPage').then(m => ({ default: m.RecommendationsPage })));
const PurchaseAssistantPage = lazy(() => import('./pages/ai/PurchaseAssistantPage').then(m => ({ default: m.PurchaseAssistantPage })));
const BranchAdminPage       = lazy(() => import('./pages/BranchAdminPage').then(m => ({ default: m.default })));

function PageFallback() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner size="lg" />
    </div>
  );
}

// Redirect non-admin roles away from pages they are not permitted to view
function AdminOnly({ children }: { children: React.ReactNode }) {
  const { role } = useAuth();
  if (role !== 'admin') return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

// AI pages call APIs behind requireFeature('ai'), which is off unless the plan
// includes it. Without the feature, show an upgrade note instead of a page
// whose every request fails with 403 ("Failed to load").
function AiOnly({ children }: { children: React.ReactNode }) {
  const { settings, loading, refresh } = useSettings();
  // Until one settings fetch has finished, don't mount the page: it would fire
  // AI requests that 403 before we know the plan.
  const fetched = useRef(false);
  if (loading) fetched.current = true;
  useEffect(() => {
    if (!settings && !loading && !fetched.current) {
      fetched.current = true;
      void refresh();
    }
  }, [settings, loading, refresh]);
  if (!settings) {
    // Settings failed to load: render the page and let it report its own errors.
    return fetched.current && !loading ? <>{children}</> : <PageFallback />;
  }
  const aiOn = (settings.features as Record<string, unknown> | undefined)?.ai === true;
  if (aiOn) return <>{children}</>;
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="max-w-md rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900">AI features are not on your plan</h2>
        <p className="mt-2 text-sm text-gray-600">
          AI reports, alerts, forecasts, chat and menu import come with the AI Suite.
          Contact DinePOS support to add it to your plan.
        </p>
        <a href="/subscription" className="mt-5 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
          View plan
        </a>
      </div>
    </div>
  );
}

// Redirect cashier away from admin/kitchen pages to their own POS interface,
// and kitchen staff to the Kitchen Display (the only screen they use).
// Phase 5 · Batch 7 (P4-AUTH-01): a waiter session only has the Tables screen on the web.
function CashierRedirect({ children, kitchenPage = false, waiterPage = false }: { children: React.ReactNode; kitchenPage?: boolean; waiterPage?: boolean }) {
  const { role } = useAuth();
  if (role === 'waiter' && !waiterPage) return <Navigate to="/tables" replace />;
  if (role === 'cashier') return <Navigate to="/cashier" replace />;
  if (role === 'kitchen' && !kitchenPage) return <Navigate to="/kitchen" replace />;
  return <>{children}</>;
}

// The billing screen is for cashiers/admins; kitchen staff go back to their display
function NotKitchen({ children }: { children: React.ReactNode }) {
  const { role } = useAuth();
  if (role === 'kitchen') return <Navigate to="/kitchen" replace />;
  if (role === 'waiter') return <Navigate to="/tables" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <ErrorBoundary>
    <BrowserRouter>
      <AuthProvider>
        <SettingsProvider>
          <SocketProvider>
            {/*
              KeyboardProvider registers a single window keydown listener.
              Components use useShortcut(key, handler) to claim shortcuts.
              Last registration wins — modal components naturally take precedence.

              LiveOrdersProvider subscribes to socket 'new_order' events and
              maintains the ordered list consumed by RightPanel + NotificationBell.
              It must be inside SocketProvider.
            */}
            <KeyboardProvider>
              <LiveOrdersProvider>
                <CashierProvider>
                <NotificationProvider>
                <Routes>
                  <Route path="/login"              element={<LoginPage />} />
                  <Route path="/register"          element={<RegisterPage />} />
                  <Route path="/register/success"  element={<RegisterSuccessPage />} />
                  <Route path="/support"           element={<SupportPage />} />
                  <Route path="/super-admin/login" element={<SuperAdminLoginPage />} />
                  <Route path="/customer-display"  element={<CustomerDisplayPage />} />
                  <Route path="/subscription-expired" element={<SubscriptionExpiredPage />} />

                  {/* Super Admin protected routes */}
                  <Route element={<SuperAdminRoute />}>
                    <Route element={<Suspense fallback={<PageFallback />}><SuperAdminLayout /></Suspense>}>
                      <Route path="/super-admin"            element={<Navigate to="/super-admin/dashboard" replace />} />
                      <Route path="/super-admin/dashboard"  element={<SADashboardPage />} />
                      <Route path="/super-admin/hotels"     element={<HotelsPage />} />
                      <Route path="/super-admin/hotels/:id" element={<HotelDetailPage />} />
                      <Route path="/super-admin/live"       element={<LiveMonitoringPage />} />
                      <Route path="/super-admin/health"     element={<SystemHealthPage />} />
                      <Route path="/super-admin/versions"       element={<VersionManagementPage />} />
                      <Route path="/super-admin/notifications" element={<SANotificationsPage />} />
                      <Route path="/super-admin/broadcast"    element={<BroadcastCenterPage />} />
                      <Route path="/super-admin/analytics"          element={<HotelAnalyticsPage />} />
                      <Route path="/super-admin/hotels/:id/health" element={<HotelHealthPage />} />
                      {/* Lead CRM — M1-M14 */}
                      <Route path="/super-admin/leads/dashboard" element={<LeadsDashboardPage />} />
                      <Route path="/super-admin/leads"           element={<LeadsPage />} />
                      <Route path="/super-admin/leads/demos"     element={<DemoRequestsPage />} />
                      <Route path="/super-admin/leads/followups" element={<FollowUpsPage />} />
                      <Route path="/super-admin/leads/pipeline"  element={<LeadPipelinePage />} />
                      <Route path="/super-admin/leads/:id"       element={<LeadDetailPage />} />
                      {/* Aggregator — M1-M15 */}
                      <Route path="/super-admin/aggregator"             element={<AggregatorDashboardPage />} />
                      <Route path="/super-admin/aggregator/hotels"      element={<AggregatorHotelsPage />} />
                      <Route path="/super-admin/aggregator/monitor"     element={<AggregatorMonitorPage />} />
                      <Route path="/super-admin/aggregator/orders"      element={<AggregatorOrdersPage />} />
                      <Route path="/super-admin/aggregator/analytics"   element={<AggregatorAnalyticsPage />} />
                      <Route path="/super-admin/aggregator/settlement"  element={<Navigate to="/super-admin/aggregator/analytics" replace />} />
                      <Route path="/super-admin/aggregator/webhooks"    element={<AggregatorWebhooksPage />} />
                      <Route path="/super-admin/aggregator/settings"    element={<AggregatorSettingsPage />} />
                      <Route path="/super-admin/aggregator/audit"       element={<AggregatorAuditPage />} />
                      <Route path="/super-admin/aggregator/reports"     element={<AggregatorReportsPage />} />
                      {/* SaaS Billing — subscription management & printer entitlement */}
                      <Route path="/super-admin/subscriptions" element={<SaasSubscriptionsPage />} />
                      <Route path="/super-admin/tickets"       element={<SATicketsPage />} />
                    </Route>
                  </Route>

                  <Route element={<AppLayout />}>
                    <Route index element={<Navigate to="/dashboard" replace />} />
                    <Route path="/dashboard"   element={<CashierRedirect><DashboardPage /></CashierRedirect>} />
                    <Route path="/tables"      element={<CashierRedirect waiterPage><TablesPage /></CashierRedirect>} />
                    <Route path="/kitchen"     element={<CashierRedirect kitchenPage><KitchenPage /></CashierRedirect>} />
                    <Route path="/kitchen/stock" element={<CashierRedirect kitchenPage><KitchenStockPage /></CashierRedirect>} />
                    <Route path="/cashier"     element={<NotKitchen><CashierPage /></NotKitchen>} />
                    <Route path="/help"        element={<Suspense fallback={<PageFallback />}><HelpPage /></Suspense>} />
                    <Route path="/orders"      element={<AdminOnly><Suspense fallback={<PageFallback />}><OrdersPage /></Suspense></AdminOnly>} />
                    <Route path="/customers"   element={<AdminOnly><Suspense fallback={<PageFallback />}><CustomersPage /></Suspense></AdminOnly>} />
                    <Route path="/campaigns"   element={<AdminOnly><Suspense fallback={<PageFallback />}><CampaignsPage /></Suspense></AdminOnly>} />
                    <Route path="/products"    element={<AdminOnly><Suspense fallback={<PageFallback />}><ProductsPage /></Suspense></AdminOnly>} />
                    <Route path="/inventory"               element={<AdminOnly><Suspense fallback={<PageFallback />}><InventoryPage /></Suspense></AdminOnly>} />
                    <Route path="/inventory-intelligence"  element={<AdminOnly><Suspense fallback={<PageFallback />}><InventoryIntelligencePage /></Suspense></AdminOnly>} />
                    <Route path="/payments"    element={<AdminOnly><Suspense fallback={<PageFallback />}><PaymentSettingsPage /></Suspense></AdminOnly>} />
                    <Route path="/reports"     element={<AdminOnly><Suspense fallback={<PageFallback />}><ReportsPage /></Suspense></AdminOnly>} />
                    <Route path="/settings"    element={<AdminOnly><Suspense fallback={<PageFallback />}><SettingsPage /></Suspense></AdminOnly>} />
                    <Route path="/reservations"   element={<AdminOnly><Suspense fallback={<PageFallback />}><ReservationsPage /></Suspense></AdminOnly>} />
                    <Route path="/online-orders" element={<AdminOnly><Suspense fallback={<PageFallback />}><OnlineOrdersPage /></Suspense></AdminOnly>} />
                    <Route path="/integrations"  element={<AdminOnly><Suspense fallback={<PageFallback />}><IntegrationsPage /></Suspense></AdminOnly>} />
                    <Route path="/menu-sync"     element={<AdminOnly><Suspense fallback={<PageFallback />}><MenuSyncPage /></Suspense></AdminOnly>} />
                    <Route path="/modifiers"     element={<AdminOnly><Suspense fallback={<PageFallback />}><ModifierGroupsPage /></Suspense></AdminOnly>} />
                    <Route path="/vendors"          element={<AdminOnly><Suspense fallback={<PageFallback />}><VendorsPage /></Suspense></AdminOnly>} />
                    <Route path="/purchase-orders" element={<AdminOnly><Suspense fallback={<PageFallback />}><PurchaseOrdersPage /></Suspense></AdminOnly>} />
                    <Route path="/grn"             element={<AdminOnly><Suspense fallback={<PageFallback />}><GRNPage /></Suspense></AdminOnly>} />
                    <Route path="/vendor-ledger"   element={<AdminOnly><Suspense fallback={<PageFallback />}><VendorLedgerPage /></Suspense></AdminOnly>} />
                    <Route path="/vendor-returns"     element={<AdminOnly><Suspense fallback={<PageFallback />}><VendorReturnsPage /></Suspense></AdminOnly>} />
                    <Route path="/purchase-invoices" element={<AdminOnly><Suspense fallback={<PageFallback />}><PurchaseInvoicesPage /></Suspense></AdminOnly>} />
                    <Route path="/coupons"         element={<AdminOnly><Suspense fallback={<PageFallback />}><CouponsPage /></Suspense></AdminOnly>} />
                    <Route path="/gift-vouchers"   element={<AdminOnly><Suspense fallback={<PageFallback />}><GiftVouchersPage /></Suspense></AdminOnly>} />
                    <Route path="/audit-logs"      element={<AdminOnly><Suspense fallback={<PageFallback />}><AuditLogsPage /></Suspense></AdminOnly>} />
                    <Route path="/subscription"    element={<AdminOnly><Suspense fallback={<PageFallback />}><SubscriptionPage /></Suspense></AdminOnly>} />
                    <Route path="/ai-menu-import"  element={<AdminOnly><AiOnly><Suspense fallback={<PageFallback />}><AIMenuImportPage /></Suspense></AiOnly></AdminOnly>} />
                    <Route path="/ai"              element={<AdminOnly><AiOnly><Suspense fallback={<PageFallback />}><AIDashboardPage /></Suspense></AiOnly></AdminOnly>} />
                    <Route path="/ai/brief"        element={<AdminOnly><AiOnly><Suspense fallback={<PageFallback />}><MorningBriefPage /></Suspense></AiOnly></AdminOnly>} />
                    <Route path="/ai/reports"      element={<AdminOnly><AiOnly><Suspense fallback={<PageFallback />}><AIReportsPage /></Suspense></AiOnly></AdminOnly>} />
                    <Route path="/ai/chat"         element={<AdminOnly><AiOnly><Suspense fallback={<PageFallback />}><AIChatPage /></Suspense></AiOnly></AdminOnly>} />
                    <Route path="/ai/forecast"     element={<AdminOnly><AiOnly><Suspense fallback={<PageFallback />}><ForecastPage /></Suspense></AiOnly></AdminOnly>} />
                    <Route path="/ai/alerts"       element={<AdminOnly><AiOnly><Suspense fallback={<PageFallback />}><AlertsPage /></Suspense></AiOnly></AdminOnly>} />
                    <Route path="/ai/recommendations" element={<AdminOnly><AiOnly><Suspense fallback={<PageFallback />}><RecommendationsPage /></Suspense></AiOnly></AdminOnly>} />
                    <Route path="/ai/purchase"     element={<AdminOnly><AiOnly><Suspense fallback={<PageFallback />}><PurchaseAssistantPage /></Suspense></AiOnly></AdminOnly>} />

                    <Route path="/branches"    element={<AdminOnly><Suspense fallback={<PageFallback />}><BranchAdminPage /></Suspense></AdminOnly>} />
                    <Route path="/waiter"   element={<Navigate to="/dashboard" replace />} />
                    <Route path="*" element={<Navigate to="/dashboard" replace />} />
                  </Route>
                </Routes>
                </NotificationProvider>
                </CashierProvider>
              </LiveOrdersProvider>
            </KeyboardProvider>
          </SocketProvider>
        </SettingsProvider>
      </AuthProvider>
    </BrowserRouter>
    </ErrorBoundary>
  );
}
