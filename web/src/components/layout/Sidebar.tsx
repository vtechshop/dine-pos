import { NavLink, useNavigate } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useSetupLock } from '../../context/SetupLockContext';
import { pathOpenWhileLocked } from '../../utils/setupLock';
import {
  LayoutDashboard, ShoppingCart, LayoutGrid, Users, Package, Archive, BarChart2,
  Settings, CalendarDays, ChefHat, CreditCard, Truck, Link2, RefreshCw,
  Store, ShoppingBag, ClipboardList, Wallet, TrendingUp, Sparkles, X, Bot, Sunrise, RotateCcw,
  FileBarChart, FileText, MessageSquare, Bell, Lightbulb, ScanLine, Tag, Gift, Shield,
  Plus, PauseCircle, Search, Printer, UserCircle, History, Building2, LifeBuoy,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCashier, type CashierTab } from '../../context/CashierContext';
import { BranchSwitcher } from '../BranchSwitcher';
import { SUPPORT_PHONE_DISPLAY } from '../../config/support';

// ── Types ──────────────────────────────────────────────────────────────────────

interface NavItem {
  to:    string;
  icon:  LucideIcon;
  label: string;
  hint?: string;
  /** Only highlight on an exact path match (for parents of other nav items). */
  end?:  boolean;
}

interface NavGroup {
  heading?: string;
  items:    NavItem[];
}

interface PosNavItem {
  key:   CashierTab;
  icon:  LucideIcon;
  label: string;
  hint?: string;
}

// ── Admin navigation ───────────────────────────────────────────────────────────

const NAV_GROUPS: NavGroup[] = [
  {
    // Operations — daily restaurant workflow, top of list
    items: [
      { to: '/dashboard',  icon: LayoutDashboard, label: 'Dashboard'  },
      { to: '/tables',     icon: LayoutGrid,      label: 'Tables',    hint: 'F3' },
      { to: '/kitchen',    icon: ChefHat,         label: 'Kitchen'    },
      { to: '/orders',     icon: ShoppingCart,    label: 'Orders'     },
    ],
  },
  {
    heading: 'Menu & Catalog',
    items: [
      { to: '/products',               icon: Package,    label: 'Menu'       },
      { to: '/inventory',              icon: Archive,    label: 'Inventory'  },
      { to: '/inventory-intelligence', icon: TrendingUp, label: 'Stock Intel' },
    ],
  },
  {
    heading: 'Customers & Promotions',
    items: [
      { to: '/customers',    icon: Users,          label: 'Customers',    hint: 'F4' },
      { to: '/campaigns',    icon: MessageSquare,  label: 'Campaigns'     },
      { to: '/coupons',      icon: Tag,            label: 'Coupons'       },
      { to: '/gift-vouchers', icon: Gift,          label: 'Gift Vouchers' },
      { to: '/reservations', icon: CalendarDays,   label: 'Reservations'  },
    ],
  },
  {
    heading: 'Purchasing',
    items: [
      { to: '/vendors',         icon: Store,         label: 'Vendors'         },
      { to: '/purchase-orders', icon: ShoppingBag,   label: 'Purchase Orders' },
      { to: '/grn',             icon: ClipboardList, label: 'Receive Goods'   },
      { to: '/vendor-returns',    icon: RotateCcw,  label: 'Returns'          },
      { to: '/purchase-invoices', icon: FileText,   label: 'Invoices'         },
      { to: '/vendor-ledger',     icon: Wallet,     label: 'Vendor Ledger'    },
    ],
  },
  {
    heading: 'Finance & Admin',
    items: [
      { to: '/reports',      icon: BarChart2,   label: 'Reports'      },
      { to: '/payments',     icon: CreditCard,  label: 'Payments'     },
      { to: '/branches',     icon: Building2,   label: 'Branches'     },
      { to: '/subscription', icon: RefreshCw,   label: 'Subscription' },
      { to: '/audit-logs',   icon: Shield,      label: 'Audit Logs'   },
      { to: '/settings',     icon: Settings,    label: 'Settings'     },
    ],
  },
  {
    heading: 'Delivery',
    items: [
      { to: '/online-orders', icon: Truck,     label: 'Online Orders' },
      { to: '/integrations',  icon: Link2,     label: 'Integrations'  },
      { to: '/menu-sync',     icon: RefreshCw, label: 'Menu Sync'     },
    ],
  },
  {
    heading: 'Restaurant Tools',
    items: [
      { to: '/ai-menu-import', icon: Sparkles, label: 'AI Menu Import' },
    ],
  },
  {
    heading: 'AI Platform',
    items: [
      { to: '/ai',                 icon: Bot,          label: 'AI Dashboard', end: true },
      { to: '/ai/brief',           icon: Sunrise,      label: 'Morning Brief'   },
      { to: '/ai/reports',         icon: FileBarChart,  label: 'AI Reports'      },
      { to: '/ai/chat',            icon: MessageSquare, label: 'AI Chat'         },
      { to: '/ai/forecast',        icon: TrendingUp,    label: 'Forecast'        },
      { to: '/ai/alerts',          icon: Bell,          label: 'Alerts'          },
      { to: '/ai/recommendations', icon: Lightbulb,     label: 'Recommendations' },
      { to: '/ai/purchase',        icon: ScanLine,      label: 'Purchase AI'     },
    ],
  },
];

// ── Cashier POS nav (drives CashierPage tabs via context) ─────────────────────

const POS_NAV: PosNavItem[] = [
  { key: 'dashboard',     icon: LayoutDashboard, label: 'POS'            },
  { key: 'new-order',     icon: Plus,            label: 'New Order',     hint: 'Ctrl+N' },
  { key: 'pending',       icon: CreditCard,      label: 'Pending Bills', hint: 'F6'     },
  { key: 'hold',          icon: PauseCircle,     label: 'Hold Bills'    },
  { key: 'tables',        icon: LayoutGrid,      label: 'Tables'        },
  { key: 'kitchen',       icon: ChefHat,         label: 'Kitchen Queue', hint: 'Ctrl+K' },
  { key: 'online-orders', icon: Truck,           label: 'Online Orders', hint: 'Ctrl+O' },
  { key: 'search',        icon: Search,          label: 'Order History', hint: 'Ctrl+F' },
  { key: 'customers',     icon: Users,           label: 'Customers',     hint: 'F4'     },
  { key: 'shift',         icon: BarChart2,       label: 'Shift'         },
  { key: 'shift-history', icon: History,         label: 'Shift History'  },
  { key: 'drawer',        icon: Wallet,          label: 'Cash Drawer',   hint: 'Ctrl+D' },
  { key: 'printers',      icon: Printer,         label: 'Printers'      },
  { key: 'profile',       icon: UserCircle,      label: 'Profile'       },
  { key: 'permissions',   icon: Shield,          label: 'Permissions'   },
];

// ── Kitchen & Waiter minimal navs ─────────────────────────────────────────────

const KITCHEN_NAV: NavItem[] = [
  { to: '/kitchen', icon: ChefHat, label: 'Kitchen Display', end: true },
  { to: '/kitchen/stock', icon: Package, label: 'Stock' },
];

const WAITER_NAV: NavItem[] = [
  { to: '/tables', icon: LayoutGrid, label: 'Tables' },
];

// ── Props ──────────────────────────────────────────────────────────────────────

interface SidebarProps {
  isOpen?: boolean;
  onClose?: () => void;
  /** Computer screens: show only the icons (names on hover). Phones always get the full slide-out menu. */
  collapsed?: boolean;
}

// ── Shared NavLink row ─────────────────────────────────────────────────────────

function NavItemRow({ item, collapsed = false }: { item: NavItem; collapsed?: boolean }) {
  const { to, icon: Icon, label, hint, end } = item;
  // Setup not finished: pages other than the setup ones show a lock (they open the Finish setup screen).
  const { locked: setupLocked } = useSetupLock();
  const locked = setupLocked && !pathOpenWhileLocked(to);
  return (
    <NavLink
      to={to}
      end={end}
      title={locked ? `${label} — finish setup first` : collapsed ? (hint ? `${label} (${hint})` : label) : undefined}
      data-locked={locked || undefined}
      aria-label={collapsed ? label : undefined}
      className={({ isActive }) =>
        `group relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${collapsed ? 'md:justify-center md:px-0' : ''} ${
          isActive
            ? 'bg-sun font-semibold text-ink shadow-sm'
            : locked ? 'text-umber/45 hover:bg-beige/40' : 'text-umber hover:bg-beige/60 hover:text-coffee'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <Icon size={16} className={`shrink-0 transition-colors ${isActive ? 'text-ink' : 'text-clay group-hover:text-coffee'}`} />
          <span className={`flex-1 ${collapsed ? 'md:hidden' : ''}`}>{label}</span>
          {locked && <Lock size={12} aria-label="Locked until setup is finished" className={`shrink-0 text-clay/60 ${collapsed ? 'md:hidden' : ''}`} />}
          {hint && !locked && (
            <span className={`text-[9px] font-mono font-semibold ${collapsed ? 'md:hidden' : ''} ${isActive ? 'text-ink/70' : 'text-clay/70'}`}>
              {hint}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

// ── Component ──────────────────────────────────────────────────────────────────

export function Sidebar({ isOpen = false, onClose, collapsed = false }: SidebarProps) {
  const hideMd = collapsed ? 'md:hidden' : '';
  const { role }                    = useAuth();
  const navigate                    = useNavigate();
  const { activeTab, setActiveTab } = useCashier();

  const isCashier = role === 'cashier';
  const isKitchen = role === 'kitchen';
  const isWaiter  = role === 'waiter';

  // ── Role-specific nav content ────────────────────────────────────────────────

  const navContent = (() => {
    // Cashier → full POS sidebar (tabs drive CashierPage via context)
    if (isCashier) {
      return (
        <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5" onClick={onClose}>
          {POS_NAV.map(item => {
            const Icon    = item.icon;
            const isActive = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => { setActiveTab(item.key); navigate('/cashier'); }}
                title={item.hint ? `${item.label} (${item.hint})` : (collapsed ? item.label : undefined)}
                aria-label={collapsed ? item.label : undefined}
                className={`group relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${collapsed ? 'md:justify-center md:px-0' : ''} ${
                  isActive
                    ? 'bg-sun font-semibold text-ink shadow-sm'
                    : 'text-umber hover:bg-beige/60 hover:text-coffee'
                }`}
              >
                <Icon size={16} className={`shrink-0 transition-colors ${isActive ? 'text-ink' : 'text-clay group-hover:text-coffee'}`} />
                {/* One line per item: names like "Kitchen Queue" used to wrap beside the shortcut */}
                <span className={`min-w-0 flex-1 truncate whitespace-nowrap text-left ${hideMd}`}>{item.label}</span>
                {/* Shortcut as a small key cap on hover / keyboard focus (also in the tooltip). It floats
                    over the end of the row, so showing it never pushes the name around. */}
                {item.hint && (
                  <kbd aria-hidden="true" className={`${hideMd} pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-border bg-canvas px-1 py-px font-mono text-[9px] font-semibold opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 ${isActive ? 'text-ink' : 'text-clay'}`}>
                    {item.hint}
                  </kbd>
                )}
              </button>
            );
          })}
        </nav>
      );
    }

    // Kitchen → only Kitchen Display
    if (isKitchen) {
      return (
        <nav className="flex-1 overflow-y-auto px-2 py-3" onClick={onClose}>
          <ul className="space-y-0.5">
            {KITCHEN_NAV.map(item => (
              <li key={item.to}><NavItemRow item={item} collapsed={collapsed} /></li>
            ))}
          </ul>
        </nav>
      );
    }

    // Waiter → Tables
    if (isWaiter) {
      return (
        <nav className="flex-1 overflow-y-auto px-2 py-3" onClick={onClose}>
          <ul className="space-y-0.5">
            {WAITER_NAV.map(item => (
              <li key={item.to}><NavItemRow item={item} collapsed={collapsed} /></li>
            ))}
          </ul>
        </nav>
      );
    }

    // Admin → full nav
    return (
      <nav className={`flex-1 overflow-y-auto overflow-x-hidden px-2 py-3 space-y-4 ${collapsed ? 'md:space-y-2' : ''}`} onClick={onClose}>
        {NAV_GROUPS.map((group, gi) => (
          <div key={gi}>
            {group.heading && (
              <p className={`mb-1 px-3 text-[9px] font-semibold uppercase tracking-widest text-muted ${hideMd}`}>
                {group.heading}
              </p>
            )}
            {/* Folded menu: a thin line instead of the group name */}
            {group.heading && collapsed && <div aria-hidden="true" className="mx-2 mb-2 hidden border-t border-border md:block" />}
            <ul className="space-y-0.5">
              {group.items.map(item => (
                <li key={item.to}><NavItemRow item={item} collapsed={collapsed} /></li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    );
  })();

  return (
    <>
      {/* Mobile backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-52 flex-col border-r border-border bg-mist transition-[transform,width] duration-200 ease-in-out ${collapsed ? 'md:w-14' : ''} md:static md:h-full md:shrink-0 md:translate-x-0 ${isOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        {/* Mobile close header */}
        <div className="flex items-center justify-between border-b border-border px-3 py-2 md:hidden">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-ink/50">
            Navigation
          </span>
          <button
            onClick={onClose}
            aria-label="Close navigation"
            className="rounded-lg p-1 text-ink/50 hover:bg-beige hover:text-ink"
          >
            <X size={15} />
          </button>
        </div>

        {/* Branch context switcher — only visible when multi-branch is active */}
        {role === 'admin' && <div className={`pt-2 ${hideMd}`}><BranchSwitcher /></div>}

        {navContent}

        <div className="border-t border-border px-2 py-2">
          {/* Help is always one click away, for every role */}
          <NavLink
            to="/help"
            onClick={onClose}
            title={'Call or WhatsApp ' + SUPPORT_PHONE_DISPLAY}
            aria-label={collapsed ? 'Help & Support' : undefined}
            className={`flex items-center gap-2.5 rounded-lg px-2 py-2 text-sm font-medium text-umber transition hover:bg-beige hover:text-coffee ${collapsed ? 'md:justify-center md:px-0' : ''}`}
          >
            <LifeBuoy size={15} className="shrink-0" />
            <span className={hideMd}>Help &amp; Support</span>
          </NavLink>
          <p className={`px-2 pt-1 text-[10px] text-ink/35 ${hideMd}`}>Dine POS Web · v1.0</p>
        </div>
      </aside>
    </>
  );
}
