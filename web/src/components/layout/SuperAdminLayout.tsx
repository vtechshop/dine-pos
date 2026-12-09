import { Fragment, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity, BarChart2, Building2, Heart, LayoutDashboard, LogOut, Megaphone, ShieldCheck, Tag,
  Truck, Hotel, Monitor, ShoppingBag, LineChart, Globe2, Settings2, ClipboardList, FileBarChart,
  Users, PhoneCall, CalendarCheck, Kanban, CreditCard, LifeBuoy, Menu, X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { SANotificationsProvider } from '../../context/SANotificationsContext';
import { SANotificationBell } from './SANotificationBell';
import { SAQuickSearch } from './SAQuickSearch';
import { LeadNotificationProvider, useLeadNotifications } from '../../context/LeadNotificationContext';
import { LeadToast } from '../ui/LeadToast';
import { SATicketsProvider, useSATickets } from '../../context/SATicketsContext';
import { SATicketToast } from '../ui/SATicketToast';
import { SATicketAlertBar } from '../ui/SATicketAlertBar';
import { RefreshPageButton } from '../ui/RefreshPageButton';

/** Red count of support tickets waiting for a reply */
function TicketBadge() {
  const { waiting } = useSATickets();
  if (waiting.length === 0) return null;
  return (
    <span className="ml-auto animate-pulse rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white" title={`${waiting.length} waiting for a reply`}>{waiting.length}</span>
  );
}

/** Count of website demo requests still marked "New" */
function DemoBadge() {
  const { newDemoCount } = useLeadNotifications();
  if (newDemoCount === 0) return null;
  return (
    <span
      className="ml-auto rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-600"
      title={`${newDemoCount} new demo request${newDemoCount === 1 ? '' : 's'}`}
    >
      {newDemoCount}
    </span>
  );
}

export function SuperAdminLayout() {
  const { logout } = useAuth();
  // Bumped by the Refresh button: re-mounts the page so it loads fresh data.
  const [refreshKey, setRefreshKey] = useState(0);
  // Phones: the sidebar is a drawer (closed by default) so pages get the full width
  const [navOpen, setNavOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => { setNavOpen(false); }, [pathname]);

  return (
    <LeadNotificationProvider>
    <SANotificationsProvider>
    <SATicketsProvider>
      <div className="flex h-screen bg-mist">
        {/* Backdrop behind the drawer (phones only) */}
        {navOpen && (
          <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setNavOpen(false)} aria-hidden="true" />
        )}

        {/* Sidebar: fixed drawer on phones, normal column from md up */}
        <aside className={`fixed inset-y-0 left-0 z-50 flex w-56 flex-shrink-0 flex-col border-r border-border bg-canvas transition-transform duration-200 ease-in-out md:static md:translate-x-0 ${navOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          {/* Brand */}
          <div className="flex items-center gap-3 border-b border-border px-5 py-4">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink">
              <ShieldCheck className="h-4 w-4 text-canvas" strokeWidth={1.5} />
            </div>
            <div>
              <p className="text-xs font-bold text-ink leading-none">Super Admin</p>
              <p className="text-[10px] text-ink/40 leading-none mt-0.5">Dine POS</p>
            </div>
            <RefreshPageButton onRefresh={() => setRefreshKey(k => k + 1)} className="ml-auto" />
            <button
              onClick={() => setNavOpen(false)}
              aria-label="Close navigation"
              className="rounded-lg p-1.5 text-ink/50 hover:bg-mist hover:text-ink md:hidden"
            >
              <X size={18} />
            </button>
          </div>

          {/* Search any page or hotel */}
          <div className="border-b border-border px-3 py-2.5">
            <SAQuickSearch />
          </div>

          {/* Nav */}
          <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
            <NavLink
              to="/super-admin/dashboard"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand/10 text-brand'
                    : 'text-ink/70 hover:bg-mist hover:text-ink'
                }`
              }
            >
              <LayoutDashboard size={16} strokeWidth={1.75} />
              Dashboard
            </NavLink>
            {/* Support first after Dashboard: a ticket means a hotel needs help now */}
            <NavLink
              to="/super-admin/tickets"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand/10 text-brand'
                    : 'text-ink/70 hover:bg-mist hover:text-ink'
                }`
              }
            >
              <LifeBuoy size={16} strokeWidth={1.75} />
              Support Tickets
              <TicketBadge />
            </NavLink>
            <NavLink
              to="/super-admin/hotels"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand/10 text-brand'
                    : 'text-ink/70 hover:bg-mist hover:text-ink'
                }`
              }
            >
              <Building2 size={16} strokeWidth={1.75} />
              Hotels
            </NavLink>
            <NavLink
              to="/super-admin/live"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand/10 text-brand'
                    : 'text-ink/70 hover:bg-mist hover:text-ink'
                }`
              }
            >
              <Activity size={16} strokeWidth={1.75} />
              Live
            </NavLink>
            <NavLink
              to="/super-admin/health"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand/10 text-brand'
                    : 'text-ink/70 hover:bg-mist hover:text-ink'
                }`
              }
            >
              <Heart size={16} strokeWidth={1.75} />
              Health
            </NavLink>
            <NavLink
              to="/super-admin/versions"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand/10 text-brand'
                    : 'text-ink/70 hover:bg-mist hover:text-ink'
                }`
              }
            >
              <Tag size={16} strokeWidth={1.75} />
              Versions
            </NavLink>

            <NavLink
              to="/super-admin/analytics"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand/10 text-brand'
                    : 'text-ink/70 hover:bg-mist hover:text-ink'
                }`
              }
            >
              <BarChart2 size={16} strokeWidth={1.75} />
              Analytics
            </NavLink>
            <NavLink
              to="/super-admin/broadcast"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand/10 text-brand'
                    : 'text-ink/70 hover:bg-mist hover:text-ink'
                }`
              }
            >
              <Megaphone size={16} strokeWidth={1.75} />
              Broadcast
            </NavLink>

            <NavLink
              to="/super-admin/subscriptions"
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-brand/10 text-brand'
                    : 'text-ink/70 hover:bg-mist hover:text-ink'
                }`
              }
            >
              <CreditCard size={16} strokeWidth={1.75} />
              Subscriptions
            </NavLink>

            {/* Notification bell — dropdown preview + badge */}
            <SANotificationBell />

            {/* ── Sales CRM ──────────────────────────────────────────── */}
            <div className="pt-3">
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-ink/30">
                Sales CRM
              </p>
              {[
                { to: '/super-admin/leads/dashboard', label: 'Dashboard',      icon: <LayoutDashboard size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/leads',           label: 'All Leads',      icon: <Users           size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/leads/demos',     label: 'Demo Requests',  icon: <CalendarCheck   size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/leads/followups', label: 'Follow Ups',     icon: <PhoneCall       size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/leads/pipeline',  label: 'Pipeline',       icon: <Kanban          size={16} strokeWidth={1.75} /> },
              ].map(({ to, label, icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/super-admin/leads'}
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                      isActive
                        ? 'bg-brand/10 text-brand'
                        : 'text-ink/70 hover:bg-mist hover:text-ink'
                    }`
                  }
                >
                  {icon}
                  {label}
                  {to === '/super-admin/leads/demos' && <DemoBadge />}
                </NavLink>
              ))}
            </div>

            {/* ── Delivery ───────────────────────────────────────────── */}
            <div className="pt-3">
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-ink/30">
                Delivery
              </p>
              {[
                { to: '/super-admin/aggregator',          label: 'Dashboard',   icon: <Truck          size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/aggregator/hotels',   label: 'Hotels',      icon: <Hotel          size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/aggregator/monitor',  label: 'Monitor',     icon: <Monitor        size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/aggregator/orders',   label: 'Orders',      icon: <ShoppingBag    size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/aggregator/analytics', label: 'Analytics',  icon: <LineChart      size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/aggregator/webhooks', label: 'Webhooks',    icon: <Globe2         size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/aggregator/settings', label: 'Settings',    icon: <Settings2      size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/aggregator/audit',    label: 'Alerts & Audit', icon: <ClipboardList size={16} strokeWidth={1.75} /> },
                { to: '/super-admin/aggregator/reports',  label: 'Reports',     icon: <FileBarChart   size={16} strokeWidth={1.75} /> },
              ].map(({ to, label, icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/super-admin/aggregator'}
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                      isActive
                        ? 'bg-brand/10 text-brand'
                        : 'text-ink/70 hover:bg-mist hover:text-ink'
                    }`
                  }
                >
                  {icon}
                  {label}
                </NavLink>
              ))}
            </div>
          </nav>

          {/* Logout */}
          <div className="border-t border-border p-3">
            <button
              onClick={logout}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-ink/60 transition hover:bg-red-50 hover:text-red-600"
            >
              <LogOut size={16} strokeWidth={1.75} />
              Sign Out
            </button>
          </div>
        </aside>

        {/* Main */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Phone top bar: opens the drawer */}
          <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-canvas px-4 py-2.5 md:hidden">
            <button
              onClick={() => setNavOpen(true)}
              aria-label="Open navigation"
              className="rounded-lg p-1.5 text-ink/60 hover:bg-mist hover:text-ink"
            >
              <Menu size={18} />
            </button>
            <ShieldCheck className="h-4 w-4 text-ink" strokeWidth={1.5} />
            <span className="text-sm font-bold text-ink">Super Admin</span>
          </div>
          {/* Waiting support tickets: always in view, above any page */}
          <SATicketAlertBar />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Fragment key={refreshKey}><Outlet /></Fragment>
          </div>
        </main>
      </div>

      {/* Real-time lead alert toast — appears on any SA page */}
      <LeadToast />
      <SATicketToast />

    </SATicketsProvider>
    </SANotificationsProvider>
    </LeadNotificationProvider>
  );
}
