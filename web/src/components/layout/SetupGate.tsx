// Shows the page, or — while the hotel's setup is not finished — a "Finish setup" screen for
// pages that stay locked until then (see utils/setupLock.ts).
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Lock, ArrowRight } from 'lucide-react';
import { useSetupLock } from '../../context/SetupLockContext';
import { pathOpenWhileLocked } from '../../utils/setupLock';

const PAGE_NAMES: Record<string, string> = {
  '/orders': 'Orders', '/kitchen': 'Kitchen', '/cashier': 'New Order', '/customers': 'Customers',
  '/campaigns': 'Campaigns', '/coupons': 'Coupons', '/gift-vouchers': 'Gift Vouchers',
  '/reservations': 'Reservations', '/inventory': 'Inventory', '/inventory-intelligence': 'Stock Intel',
  '/reports': 'Reports', '/payments': 'Payments', '/vendors': 'Vendors', '/purchase-orders': 'Purchase Orders',
  '/grn': 'Receive Goods', '/vendor-returns': 'Returns', '/purchase-invoices': 'Invoices',
  '/vendor-ledger': 'Vendor Ledger', '/branches': 'Branches', '/audit-logs': 'Audit Logs',
  '/online-orders': 'Online Orders', '/integrations': 'Integrations', '/menu-sync': 'Menu Sync', '/ai': 'AI',
};

function pageName(pathname: string): string {
  const hit = Object.keys(PAGE_NAMES).find(p => pathname === p || pathname.startsWith(`${p}/`));
  return hit ? PAGE_NAMES[hit] : 'this page';
}

export function FinishSetupScreen({ pathname }: { pathname: string }) {
  const { required } = useSetupLock();
  const left = required.filter(s => !s.done);
  const next = left[0];
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-6" data-testid="finish-setup">
      <div className="w-full max-w-md rounded-2xl border border-border bg-canvas p-7 text-center shadow-sm">
        <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand/10 text-brand">
          <Lock size={22} />
        </span>
        <h2 className="text-lg font-semibold text-ink">Finish setup to use {pageName(pathname)}</h2>
        <p className="mt-1 text-sm text-ink/60">
          {left.length === 1 ? '1 step left:' : `${left.length} steps left:`}
        </p>
        <ul className="mx-auto mt-3 inline-block space-y-1.5 text-left text-sm text-ink">
          {left.map(s => (
            <li key={s.key} className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden /> {s.title}
            </li>
          ))}
        </ul>
        {next && (
          <div className="mt-5">
            <Link to={next.to}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand/90">
              {next.action} <ArrowRight size={14} />
            </Link>
          </div>
        )}
        <p className="mt-4 text-xs text-ink/45">
          The rest of DinePOS opens as soon as these are done. <Link to="/dashboard" className="text-brand hover:underline">Back to Dashboard</Link>
        </p>
      </div>
    </div>
  );
}

export function SetupGate({ children }: { children: ReactNode }) {
  const { locked } = useSetupLock();
  const { pathname } = useLocation();
  if (locked && !pathOpenWhileLocked(pathname)) return <FinishSetupScreen pathname={pathname} />;
  return <>{children}</>;
}
