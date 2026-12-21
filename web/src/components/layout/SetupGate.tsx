// Shows the page, or — while the hotel's setup is not finished — a "Finish setup" screen for
// pages that stay locked until then (see utils/setupLock.ts).
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Lock, ArrowRight, Clock } from 'lucide-react';
import { useSetupLock } from '../../context/SetupLockContext';
import { useSettings } from '../../context/SettingsContext';
import { stepNeed } from '../../utils/getStarted';
import { PendingApprovalBar, SetupDoneBar, SetupGuideBar } from './SetupGuide';
import { SetupCoach } from './SetupCoach';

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
  const { required, approvalPending } = useSetupLock();
  const { settings } = useSettings();
  const left = required.filter(s => !s.done);
  const next = left[0];
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-6" data-testid="finish-setup">
      <div className="w-full max-w-md rounded-2xl border border-border bg-canvas p-7 text-center shadow-sm">
        <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand/10 text-brand">
          {approvalPending ? <Clock size={22} /> : <Lock size={22} />}
        </span>
        <h2 className="text-lg font-semibold text-ink">
          {approvalPending ? `${pageName(pathname)} opens after approval` : `Finish setup to use ${pageName(pathname)}`}
        </h2>
        {approvalPending && (
          <p className="mt-1 text-sm text-ink/60" data-testid="finish-setup-pending">
            Your registration is waiting for approval. You can set up your hotel meanwhile.
          </p>
        )}
        <p className="mt-1 text-sm text-ink/60">
          {left.length === 0 ? 'Your setup is done.' : left.length === 1 ? '1 step left:' : `${left.length} steps left:`}
        </p>
        <ul className="mx-auto mt-3 inline-block space-y-1.5 text-left text-sm text-ink">
          {left.map(s => (
            <li key={s.key} className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden /> {s.title}
              <span className="text-xs text-brand">— {stepNeed(s, settings)}</span>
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
          {approvalPending
            ? 'Everything opens once your registration is approved. We will message you on WhatsApp.'
            : 'The rest of DinePOS opens as soon as these are done.'}{' '}
          <Link to="/dashboard" className="text-brand hover:underline">Back to Dashboard</Link>
        </p>
      </div>
    </div>
  );
}

export function SetupGate({ children }: { children: ReactNode }) {
  const { locked, justUnlocked, isOpen, approvalPending } = useSetupLock();
  const { pathname } = useLocation();
  if (locked && !isOpen(pathname)) return <FinishSetupScreen pathname={pathname} />;
  // The step-by-step guide on setup pages (the Dashboard has its own Get started card), and the
  // one-time "All set" bar. Pages size themselves to the space left under the bar. The wrapper is
  // always there so a bar coming or going never remounts the page (typed text would be lost).
  const guide = locked && pathname !== '/dashboard';
  return (
    <div data-print-expand className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {approvalPending && <PendingApprovalBar />}
      {guide ? <SetupGuideBar /> : justUnlocked ? <SetupDoneBar /> : null}
      {guide && <SetupCoach />}
      <div data-print-expand className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </div>
  );
}
