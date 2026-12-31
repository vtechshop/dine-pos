import { useState, useEffect, useCallback, useId, isValidElement, cloneElement } from 'react';
import type { ReactElement } from 'react';
import {
  User, Building2, Users, Printer, Heart, Flag, Shield,
  Plus, Pencil, Trash2, RefreshCw, LogOut, Wifi, WifiOff, Check, Lock, Eye, EyeOff,
  type LucideIcon,
} from 'lucide-react';
import { useSettingsDraft } from '../hooks/useSettingsDraft';
import { useSettings } from '../context/SettingsContext';
import { updateSettings, fetchSubscription, updateOrgLoyaltySetting, updateBranchOrgLoyaltyEnabled } from '../api/settings';
import type { SubscriptionInfo } from '../api/settings';
import { fetchBranches } from '../api/branches';
import type { Branch } from '../api/branches';
import {
  fetchCashiers, toggleCashier, deleteCashier,
  fetchWaiters, toggleWaiter, deleteWaiter,
} from '../api/staff';
import type { StaffMember } from '../api/staff';
import { fetchSessionDevices, logoutDevice, logoutAllDevices } from '../api/devices';
import type { SessionDevice } from '../api/devices';
import { fetchPrinterDevices } from '../api/dashboard';
import { apiFetch } from '../api/client';
import { fetchDiscountPolicy, updateDiscountPolicy } from '../api/orders';
import { changePassword } from '../api/auth';
import { StaffDrawer } from '../components/settings/StaffDrawer';
import { ErrorPopup } from '../components/ui/ErrorPopup';
import type { Settings, PrinterDeviceStatus, LoyaltySettings } from '../types';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSetupLock } from '../context/SetupLockContext';
import { bankNeeded, missingDetails, nextStep, setupSteps } from '../utils/getStarted';
import { lockSteps } from '../utils/setupLock';

// ── Shared UI helpers ─────────────────────────────────────────────────────────

const inp =
  'h-9 w-full rounded-lg border border-border bg-canvas px-3 text-sm text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20';

// A box the setup still needs (see ProfileSection): highlighted, with a one-line hint under it.
const neededBox = '!border-brand/60 ring-1 ring-brand/20';
function NeededHint() {
  return <p className="mt-1 text-[11px] font-medium text-brand" data-testid="needed-hint">Needed to unlock DinePOS</p>;
}

function F({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink/40">
        {label}
      </label>
      {children && isValidElement(children)
        ? cloneElement(children as ReactElement<{ id?: string }>, { id })
        : children}
    </div>
  );
}

/** Password box with an eye button to show / hide what was typed. */
function PasswordField({ id, value, onChange, autoComplete }: {
  id: string; value: string; onChange: (v: string) => void; autoComplete: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} required value={value}
        onChange={e => onChange(e.target.value)}
        className="w-full rounded-lg border border-border bg-canvas py-2 pl-3 pr-10 text-sm text-ink outline-none focus:border-brand/50" />
      <button type="button" onClick={() => setShow(s => !s)}
        aria-label={show ? 'Hide password' : 'Show password'} data-testid={`${id}-eye`}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-ink/40 hover:text-ink/70">
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

function SectionCard({ title, children, badge }: { title: string; children: React.ReactNode; badge?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-canvas p-6">
      <div className="mb-5 flex items-center gap-2">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {badge}
      </div>
      {children}
    </div>
  );
}

function InheritedBadge({ onReset }: { onReset?: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-600">
      Inherited from Organization
      {onReset && (
        <button
          onClick={onReset}
          className="ml-1 underline hover:text-blue-800"
          title="Override with branch-specific value"
        >
          Override
        </button>
      )}
    </span>
  );
}

function isInherited(settings: Settings, field: string): boolean {
  return Array.isArray(settings._inheritedFromOrg) && settings._inheritedFromOrg.includes(field);
}

async function resetInheritedFields(fields: string[]): Promise<void> {
  await apiFetch('/api/settings/reset-fields', {
    method: 'POST',
    body: JSON.stringify({ fields }),
  });
}

function SaveRow({ onSave, saving, msg, label = 'Save Changes' }: {
  onSave: () => void; saving: boolean; msg: string | null; label?: string;
}) {
  const isOk = msg?.startsWith('Saved');
  return (
    <div className="mt-5 flex items-center justify-between border-t border-border pt-5">
      <p className={`text-xs font-medium ${isOk ? 'text-green-600' : msg ? 'text-red-500' : 'opacity-0'}`}>
        {msg ?? '-'}
      </p>
      <button
        onClick={onSave}
        disabled={saving}
        className="flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand/90 disabled:opacity-40"
      >
        {saving ? 'Saving…' : isOk ? <><Check size={12} /> Saved</> : label}
      </button>
    </div>
  );
}

// ── useSave — shared save + feedback logic ─────────────────────────────────────

function useSave(refresh: () => Promise<void>, onSent?: (data: Partial<Settings>) => void) {
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const save = useCallback(
    async (data: Partial<Settings> & { kitchenPin?: string }): Promise<boolean> => {
      setSaving(true);
      setMsg(null);
      try {
        await updateSettings(data);
        onSent?.(data);
        await refresh();
        setMsg('Saved ✓');
        setTimeout(() => setMsg(null), 2500);
        return true;
      } catch (e) {
        setMsg(e instanceof Error ? e.message : 'Save failed');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [refresh, onSent],
  );

  // Phase 5 · Batch 7: a check on the form failed — show why, send nothing
  const fail = useCallback((message: string) => setMsg(message), []);

  return { save, saving, msg, fail };
}

// Phase 5 · Batch 7 (P4-CATALOG-12): a Bluetooth printer address is six hex pairs, e.g. 00:11:22:33:44:55
const BT_MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i;

// ── ProfileSection ────────────────────────────────────────────────────────────

type ProfileDraft = {
  hotelName: string;
  ownerName: string;
  businessType: Settings['businessType'];
  phone: string;
  email: string;
  address: string;
  upiId: string;
  defaultTaxPercent: number;
  currencySymbol: string;
  footerText: string;
  qrGuestTimeoutMinutes: number;
  roleImageAdmin: string;
};

function toProfileDraft(s: Settings): ProfileDraft {
  return {
    hotelName: s.hotelName ?? '',
    ownerName: s.ownerName ?? '',
    businessType: s.businessType,
    phone: s.phone ?? '',
    email: s.email ?? '',
    address: s.address ?? '',
    upiId: s.upiId ?? '',
    defaultTaxPercent: s.defaultTaxPercent ?? 5,
    currencySymbol: s.currencySymbol ?? '₹',
    footerText: s.footerText ?? '',
    qrGuestTimeoutMinutes: s.qrGuestTimeoutMinutes ?? 15,
    roleImageAdmin: s.roleImageAdmin ?? '',
  };
}

function ProfileSection({ settings, refresh }: { settings: Settings; refresh: () => Promise<void> }) {
  const { d, setD, markSent, discard } = useSettingsDraft<ProfileDraft>(settings, toProfileDraft);
  const { save, saving, msg, fail } = useSave(refresh, markSent);
  const navigate = useNavigate();
  // Setup not finished and the hotel details step still open: mark the boxes that are needed and
  // "Save and continue" takes the admin straight to the next step (owner, 21 Dec 2026).
  const { locked, required, counts, approvalPending } = useSetupLock();
  const guided = locked && required.some(s => s.key === 'details' && !s.done);
  const needed = (v: string) => guided && !v.trim();

  const saveProfile = async () => {
    // P4-CATALOG-11: the name is on every bill — it cannot be blank
    if (!d.hotelName.trim()) { fail('Hotel name is required'); return; }
    if (!guided) { void save(d); return; }
    const miss = missingDetails(d);
    if (miss.length) { fail(`Fill in ${miss.join(', ')} to continue`); return; }
    if (!(await save(d))) return;
    const next = counts
      ? nextStep(lockSteps(setupSteps({ ...settings, ...d }, counts, { legal: approvalPending }), settings.features))
      : null;
    navigate(next ? next.to : '/dashboard');
  };

  const handleLogo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 256 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => setD(p => ({ ...p, roleImageAdmin: reader.result as string }));
    reader.readAsDataURL(file);
  };

  const inherited = (field: string) => isInherited(settings, field);
  const resetField = async (field: keyof ProfileDraft) => { await resetInheritedFields([field]); discard(field); await refresh(); };

  return (
    <div className="space-y-5">
      <SectionCard title="Hotel Identity">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <F label="Hotel Name *">
              <input value={d.hotelName} onChange={e => setD(p => ({ ...p, hotelName: e.target.value }))} data-coach="details-hotelName"
                className={needed(d.hotelName) ? `${inp} ${neededBox}` : inp} />
            </F>
            {needed(d.hotelName) && <NeededHint />}
          </div>
          <F label="Owner Name">
            <input value={d.ownerName} onChange={e => setD(p => ({ ...p, ownerName: e.target.value }))} className={inp} />
          </F>
          <div>
            <div className="mb-1 flex items-center gap-2">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-ink/40">Business Type</label>
              {inherited('businessType') && <InheritedBadge onReset={() => void resetField('businessType')} />}
            </div>
            <select
              value={d.businessType ?? ''}
              onChange={e => setD(p => ({ ...p, businessType: (e.target.value || undefined) as Settings['businessType'] }))}
              className={inp}
            >
              <option value="">Select…</option>
              <option value="veg">Vegetarian Only</option>
              <option value="non-veg">Non-Vegetarian</option>
              <option value="both">Veg &amp; Non-Veg</option>
            </select>
          </div>
          <div>
            <div className="mb-1 flex items-center gap-2">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-ink/40">Currency Symbol</label>
              {inherited('currencySymbol') && <InheritedBadge onReset={() => void resetField('currencySymbol')} />}
            </div>
            <input value={d.currencySymbol} onChange={e => setD(p => ({ ...p, currencySymbol: e.target.value }))} maxLength={3} className={inp} />
          </div>
          <div>
            <div className="mb-1 flex items-center gap-2">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-ink/40">Default Tax %</label>
              {inherited('defaultTaxPercent') && <InheritedBadge onReset={() => void resetField('defaultTaxPercent')} />}
            </div>
            <input type="number" min={0} max={28} step={0.5} value={d.defaultTaxPercent} onChange={e => setD(p => ({ ...p, defaultTaxPercent: Number(e.target.value) }))} className={inp} />
          </div>
          <F label="QR Session Timeout (min)">
            <input type="number" min={1} max={180} value={d.qrGuestTimeoutMinutes} onChange={e => setD(p => ({ ...p, qrGuestTimeoutMinutes: Number(e.target.value) }))} className={inp} />
          </F>
        </div>
      </SectionCard>

      <SectionCard title="Contact">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <F label={guided ? 'Phone *' : 'Phone'}>
              <input type="tel" value={d.phone} onChange={e => setD(p => ({ ...p, phone: e.target.value }))}
                data-testid="profile-phone" data-coach="details-phone" className={needed(d.phone) ? `${inp} ${neededBox}` : inp} />
            </F>
            {needed(d.phone) && <NeededHint />}
          </div>
          <F label="Email">
            <input type="email" value={d.email} onChange={e => setD(p => ({ ...p, email: e.target.value }))} className={inp} />
          </F>
          <F label="UPI ID">
            <input value={d.upiId} onChange={e => setD(p => ({ ...p, upiId: e.target.value }))} placeholder="hotel@upi" className={inp} />
          </F>
        </div>
        <div className="mt-4">
          <F label={guided ? 'Address *' : 'Address'}>
            <textarea
              value={d.address}
              onChange={e => setD(p => ({ ...p, address: e.target.value }))}
              rows={3}
              data-testid="profile-address"
              data-coach="details-address"
              className={`w-full resize-none rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-brand/50 focus:ring-1 focus:ring-brand/20${needed(d.address) ? ` ${neededBox}` : ''}`}
            />
          </F>
          {needed(d.address) && <NeededHint />}
        </div>
        <div className="mt-4">
          <div>
            <div className="mb-1 flex items-center gap-2">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-ink/40">Receipt Footer Text</label>
              {inherited('footerText') && <InheritedBadge onReset={() => void resetField('footerText')} />}
            </div>
            <input value={d.footerText} onChange={e => setD(p => ({ ...p, footerText: e.target.value }))} placeholder="Thank you for dining with us!" className={inp} />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Hotel Logo">
        <div className="flex items-center gap-5">
          {d.roleImageAdmin ? (
            <img src={d.roleImageAdmin} alt="Hotel logo" className="h-16 w-16 rounded-xl border border-border object-contain" />
          ) : (
            <div className="flex h-16 w-16 items-center justify-center rounded-xl border-2 border-dashed border-border text-ink/20">
              <Building2 size={24} />
            </div>
          )}
          <div>
            <label className="cursor-pointer rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-ink/60 hover:bg-ink/5">
              Choose Image
              <input type="file" accept="image/*" className="hidden" onChange={handleLogo} />
            </label>
            <p className="mt-1.5 text-[10px] text-ink/30">PNG or JPG · Max 256 KB</p>
            {d.roleImageAdmin && (
              <button
                onClick={() => setD(p => ({ ...p, roleImageAdmin: '' }))}
                className="mt-1 text-[10px] text-red-400 hover:text-red-500"
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </SectionCard>

      <SaveRow
        onSave={() => void saveProfile()}
        saving={saving}
        msg={msg}
        label={guided ? 'Save and continue →' : undefined}
      />
    </div>
  );
}

// ── LegalSection ──────────────────────────────────────────────────────────────

type LegalDraft = {
  gstNumber: string;
  fssaiNumber: string;
  panNumber: string;
  bankName: string;
  bankAccountHolder: string;
  bankAccountNumber: string;
  bankIfscCode: string;
};

function toLegalDraft(s: Settings): LegalDraft {
  return {
    gstNumber: s.gstNumber ?? '',
    fssaiNumber: s.fssaiNumber ?? '',
    panNumber: s.panNumber ?? '',
    bankName: s.bankName ?? '',
    bankAccountHolder: s.bankAccountHolder ?? '',
    bankAccountNumber: s.bankAccountNumber ?? '',
    bankIfscCode: s.bankIfscCode ?? '',
  };
}

// Legal fields are write-once: the server rejects changes to a saved value (support can unlock).
// FSSAI is mandatory. GST is optional (owner, 22 Dec 2026: "gst is not mandatory" — not every
// restaurant is GST-registered), and so is PAN (owner, 28 Dec 2026). Bank details are mandatory only for hotels taking online
// payments (bankNeeded: Payment Processing or Kiosk on). A value that is typed must still be valid;
// an empty one can be added later.
// Patterns mirror backend/src/utils/validation.ts.
const LEGAL_RULES: Record<keyof LegalDraft, { label: string; re?: RegExp; mono?: boolean; upper?: boolean; placeholder?: string; optional?: boolean; bank?: boolean }> = {
  gstNumber:         { label: 'GST Number',          re: /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/, mono: true, upper: true, placeholder: '27AABCU9603R1ZX', optional: true },
  fssaiNumber:       { label: 'FSSAI License No.',   re: /^\d{14}$/,                          mono: true, placeholder: '10022021000123' },
  panNumber:         { label: 'PAN Number',          re: /^[A-Z]{5}\d{4}[A-Z]$/,              mono: true, upper: true, placeholder: 'AABCU9603R', optional: true },
  bankName:          { label: 'Bank Name',           placeholder: 'HDFC Bank', bank: true },
  bankAccountHolder: { label: 'Account Holder Name', bank: true },
  bankAccountNumber: { label: 'Account Number',      re: /^\d{9,18}$/,                        mono: true, bank: true },
  bankIfscCode:      { label: 'IFSC Code',           re: /^[A-Z]{4}0[A-Z\d]{6}$/,             mono: true, upper: true, placeholder: 'HDFC0001234', bank: true },
};

function LegalSection({ settings, refresh }: { settings: Settings; refresh: () => Promise<void> }) {
  const { d, setD, markSent } = useSettingsDraft<LegalDraft>(settings, toLegalDraft);
  const { save, saving, msg } = useSave(refresh, markSent);
  // Waiting for approval with the legal step open: after saving, go straight to the next step.
  const navigate = useNavigate();
  const { locked, required, counts, approvalPending } = useSetupLock();
  const guided = locked && required.some(s => s.key === 'legal' && !s.done);
  const saveLegal = async () => {
    if (!(await save(d)) || !guided) return;
    const next = counts
      ? nextStep(lockSteps(setupSteps({ ...settings, ...d }, counts, { legal: approvalPending }), settings.features))
      : null;
    navigate(next ? next.to : '/dashboard');
  };
  const [formError, setFormError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const needBank = bankNeeded(settings);
  const isRequired = (k: keyof LegalDraft) => !LEGAL_RULES[k].optional && (!LEGAL_RULES[k].bank || needBank);

  const saved     = toLegalDraft(settings);
  const isLocked  = (k: keyof LegalDraft) => saved[k].trim() !== '';
  const allLocked = (Object.keys(LEGAL_RULES) as (keyof LegalDraft)[]).every(isLocked);

  function validate(): string | null {
    for (const k of Object.keys(LEGAL_RULES) as (keyof LegalDraft)[]) {
      const rule = LEGAL_RULES[k];
      const v = k === 'bankAccountNumber' ? d[k].replace(/\s+/g, '') : d[k].trim();
      if (!v) { if (!isRequired(k)) continue; return `${rule.label} is required`; }
      if (rule.re && !rule.re.test(v)) return `Enter a valid ${rule.label}`;
    }
    return null;
  }

  function onSave() {
    const err = validate();
    if (err) { setFormError(err); return; }
    setConfirming(true);
  }

  function field(k: keyof LegalDraft) {
    const rule   = LEGAL_RULES[k];
    const locked = isLocked(k);
    return (
      <F label={isRequired(k) ? `${rule.label} *` : k === 'gstNumber' ? `${rule.label} (if registered)` : `${rule.label} (optional)`}>
        <div className="relative">
          <input
            value={d[k]}
            readOnly={locked}
            onChange={e => setD(p => ({ ...p, [k]: rule.upper ? e.target.value.toUpperCase() : e.target.value }))}
            placeholder={rule.placeholder}
            data-coach={`legal-${k}`}
            title={locked ? 'Locked after saving. Contact support to change it.' : undefined}
            className={`${inp} ${rule.mono ? 'font-mono' : ''} ${locked ? 'cursor-not-allowed bg-mist pr-8 text-ink/60' : ''}`}
          />
          {locked && <Lock size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/35" />}
        </div>
      </F>
    );
  }

  return (
    <div className="space-y-5">
      <ErrorPopup message={formError} onClose={() => setFormError(null)} />

      <SectionCard title="Tax & Compliance">
        <div className="grid grid-cols-2 gap-4">
          {field('gstNumber')}
          {field('fssaiNumber')}
          <div className="col-span-1">{field('panNumber')}</div>
        </div>
      </SectionCard>

      <SectionCard title="Bank Details">
        <p className="mb-4 text-xs text-ink/55" data-testid="bank-note">
          {needBank
            ? 'Required: this hotel takes online payments (Payment Processing or Kiosk is on).'
            : 'Optional. Needed only if you take online payments (Razorpay or other gateways) or use Kiosk.'}
        </p>
        <div className="grid grid-cols-2 gap-4">
          {field('bankName')}
          {field('bankAccountHolder')}
          {field('bankAccountNumber')}
          {field('bankIfscCode')}
        </div>
      </SectionCard>

      <p className="flex items-center gap-1.5 text-xs text-ink/50">
        <Lock size={12} />
        {needBank ? 'FSSAI and bank details are required; GST and PAN only if you have them.' : 'Only FSSAI is required; GST, PAN and bank details only if they apply.'} Once saved they can't be changed. Contact support to correct a mistake.
      </p>

      {!allLocked && <SaveRow onSave={onSave} saving={saving} msg={msg} />}

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" onClick={() => setConfirming(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-canvas p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="mb-1 text-base font-bold text-ink">Save legal details?</h3>
            <p className="mb-4 text-xs text-ink/60">
              Check them carefully. After saving, they can't be changed here.{(Object.keys(LEGAL_RULES) as (keyof LegalDraft)[]).some(k => !d[k].trim()) && ' Anything left empty can be added later.'}
            </p>
            <div className="mb-5 space-y-1 rounded-xl border border-border bg-mist px-4 py-3 text-xs">
              {(Object.keys(LEGAL_RULES) as (keyof LegalDraft)[]).map(k => (
                <div key={k} className="flex justify-between gap-3">
                  <span className="text-ink/50">{LEGAL_RULES[k].label}</span>
                  <span className="truncate font-mono text-ink">{d[k].trim() || (k === 'gstNumber' ? 'Not registered' : 'Not added')}</span>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setConfirming(false)}
                className="flex-1 rounded-xl border border-border py-2.5 text-sm font-medium text-ink/70 hover:bg-mist"
              >
                Edit
              </button>
              <button
                onClick={() => { setConfirming(false); void saveLegal(); }}
                disabled={saving}
                className="flex-1 rounded-xl bg-brand py-2.5 text-sm font-bold text-white hover:bg-brand/90 disabled:opacity-40"
              >
                Confirm &amp; Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── StaffTable (extracted to top level to avoid component-during-render) ──────

interface StaffTableProps {
  members: StaffMember[];
  role: 'cashier' | 'waiter';
  confirmDelId: string | null;
  onAdd: () => void;
  onEdit: (m: StaffMember) => void;
  onToggle: (id: string) => void;
  onDeleteRequest: (id: string) => void;
  onDeleteConfirm: () => void;
  onDeleteCancel: () => void;
}

function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

// Rows are grid <div>s with table roles (not <table>): each row stays the innermost box that
// holds that person's Edit and Active buttons, which the Staff tests rely on.
function StaffTable({ members, role, confirmDelId, onAdd, onEdit, onToggle, onDeleteRequest, onDeleteConfirm, onDeleteCancel }: StaffTableProps) {
  const showTables = role === 'waiter' && members.some(m => m.tablesToday !== undefined);
  const cols = showTables
    ? 'grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_auto_auto]'
    : 'grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto_auto]';
  const label = role === 'cashier' ? 'Cashiers' : 'Waiters';
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-canvas">
      <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
        <h4 className="text-sm font-semibold text-ink">
          {label}
          <span className="ml-2 rounded-full bg-border/60 px-2 py-0.5 text-[11px] font-medium text-ink/55">
            {members.length}
          </span>
        </h4>
        <button
          onClick={onAdd}
          className="flex items-center gap-1.5 rounded-lg bg-action px-3 py-2 text-xs font-semibold text-white hover:bg-coffee"
        >
          <Plus size={13} /> Add {role === 'cashier' ? 'Cashier' : 'Waiter'}
        </button>
      </div>
      {members.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-ink/35">No {role}s added yet.</p>
      ) : (
        <div role="table" aria-label={label}>
          <div role="row" className={`grid ${cols} items-center gap-3 border-b border-border bg-mist/50 px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink/45`}>
            <div role="columnheader">Name</div>
            <div role="columnheader">Code</div>
            <div role="columnheader">Phone</div>
            {showTables && <div role="columnheader">Tables served</div>}
            <div role="columnheader" className="w-[4.5rem] text-center">Status</div>
            <div role="columnheader" className="w-[5.5rem] text-right">Action</div>
          </div>
          {members.map(m => (
            <div key={m._id} role="row" className={`grid ${cols} items-center gap-3 border-b border-border/60 px-5 py-3 last:border-b-0 hover:bg-mist/30`}>
              <div role="cell" className="flex min-w-0 items-center gap-2.5">
                <div aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                  m.isActive ? 'bg-brand/10 text-brand' : 'bg-ink/5 text-ink/35'
                }`}>
                  {initialsOf(m.name)}
                </div>
                <p className={`truncate text-sm font-medium ${m.isActive ? 'text-ink' : 'text-ink/45'}`}>{m.name}</p>
              </div>
              <div role="cell">
                <span className="rounded-md bg-ink/5 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink/60">
                  {m.employeeCode}
                </span>
              </div>
              <div role="cell" className="truncate text-xs tabular-nums text-ink/60">{m.mobile || '—'}</div>
              {showTables && (
                <div role="cell" title="Tables this waiter opened or served an order at">
                  {m.tablesToday !== undefined ? (
                    <>
                      <p className="text-sm font-semibold tabular-nums text-ink">
                        {m.tablesToday} <span className="text-[10px] font-normal text-ink/50">{m.tablesToday === 1 ? 'table' : 'tables'} today</span>
                      </p>
                      <p className="text-[10px] tabular-nums text-ink/40">{m.tables30d ?? 0} in last 30 days</p>
                    </>
                  ) : <span className="text-xs text-ink/30">—</span>}
                </div>
              )}
              <div role="cell" className="w-[4.5rem] text-center">
                <button
                  onClick={() => onToggle(m._id)}
                  title={m.isActive ? 'Click to make inactive' : 'Click to make active'}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    m.isActive
                      ? 'bg-green-100 text-green-700 hover:bg-green-200'
                      : 'bg-red-100 text-red-600 hover:bg-red-200'
                  }`}
                >
                  {m.isActive ? 'Active' : 'Inactive'}
                </button>
              </div>
              <div role="cell" className="flex w-[5.5rem] justify-end">
                {confirmDelId === m._id ? (
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-red-500">Delete?</span>
                    <button onClick={onDeleteConfirm} className="rounded bg-red-500 px-2 py-0.5 text-[10px] text-white">
                      Yes
                    </button>
                    <button onClick={onDeleteCancel} className="rounded border border-border px-2 py-0.5 text-[10px] text-ink/50">
                      No
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button onClick={() => onEdit(m)} aria-label={`Edit ${m.name}`} className="rounded-lg border border-border p-1.5 text-ink/55 hover:bg-ink/5">
                      <Pencil size={13} />
                    </button>
                    <button onClick={() => onDeleteRequest(m._id)} aria-label={`Delete ${m.name}`} className="rounded-lg border border-red-200 p-1.5 text-red-500 hover:bg-red-50">
                      <Trash2 size={13} />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── StaffSection ──────────────────────────────────────────────────────────────

function StaffSection({ settings, refresh }: { settings: Settings; refresh: () => Promise<void> }) {
  const [cashiers, setCashiers] = useState<StaffMember[]>([]);
  const [waiters, setWaiters] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<{ role: 'cashier' | 'waiter'; staff: StaffMember | null } | null>(null);
  const [confirmDel, setConfirmDel] = useState<{ role: 'cashier' | 'waiter'; id: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [c, w] = await Promise.all([fetchCashiers(), fetchWaiters()]);
      setCashiers(c);
      setWaiters(w);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load staff');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const handleToggle = async (role: 'cashier' | 'waiter', id: string) => {
    setError(null);
    try {
      const res = role === 'cashier' ? await toggleCashier(id) : await toggleWaiter(id);
      const setter = role === 'cashier' ? setCashiers : setWaiters;
      setter(prev => prev.map(m => (m._id === id ? { ...m, isActive: res.isActive } : m)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to toggle staff status');
    }
  };

  const handleDelete = async () => {
    if (!confirmDel) return;
    setError(null);
    try {
      if (confirmDel.role === 'cashier') {
        await deleteCashier(confirmDel.id);
        setCashiers(prev => prev.filter(m => m._id !== confirmDel.id));
      } else {
        await deleteWaiter(confirmDel.id);
        setWaiters(prev => prev.filter(m => m._id !== confirmDel.id));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete staff member');
    }
    setConfirmDel(null);
  };

  const handleSave = (saved: StaffMember, role: 'cashier' | 'waiter') => {
    const setter = role === 'cashier' ? setCashiers : setWaiters;
    setter(prev => {
      const idx = prev.findIndex(m => m._id === saved._id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = saved;
        return next;
      }
      return [...prev, saved];
    });
    setDrawer(null);
  };

  if (loading) {
    return <div className="flex h-40 items-center justify-center text-sm text-ink/30">Loading staff…</div>;
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-lg border border-brand/20 bg-brand/10 px-4 py-2.5 text-xs text-brand">
          {error}
        </div>
      )}
      <StaffTable
        members={cashiers}
        role="cashier"
        confirmDelId={confirmDel?.role === 'cashier' ? confirmDel.id : null}
        onAdd={() => setDrawer({ role: 'cashier', staff: null })}
        onEdit={m => setDrawer({ role: 'cashier', staff: m })}
        onToggle={id => void handleToggle('cashier', id)}
        onDeleteRequest={id => setConfirmDel({ role: 'cashier', id })}
        onDeleteConfirm={() => void handleDelete()}
        onDeleteCancel={() => setConfirmDel(null)}
      />
      <StaffTable
        members={waiters}
        role="waiter"
        confirmDelId={confirmDel?.role === 'waiter' ? confirmDel.id : null}
        onAdd={() => setDrawer({ role: 'waiter', staff: null })}
        onEdit={m => setDrawer({ role: 'waiter', staff: m })}
        onToggle={id => void handleToggle('waiter', id)}
        onDeleteRequest={id => setConfirmDel({ role: 'waiter', id })}
        onDeleteConfirm={() => void handleDelete()}
        onDeleteCancel={() => setConfirmDel(null)}
      />
      <KitchenPinCard settings={settings} refresh={refresh} />
      <CashierPermissionsCard />
      {drawer && (
        <StaffDrawer
          role={drawer.role}
          staff={drawer.staff}
          onSave={saved => handleSave(saved, drawer.role)}
          onClose={() => setDrawer(null)}
        />
      )}
    </div>
  );
}

// ── Kitchen login PIN ─────────────────────────────────────────────────────────
// On the Staff tab with the other logins (owner, 28 Dec 2026); it used to sit under Printers.

function KitchenPinCard({ settings, refresh }: { settings: Settings; refresh: () => Promise<void> }) {
  // The server sends the admin only a scrambled copy of the PIN: enough to know one is set.
  const [hasPin, setHasPin] = useState(Boolean(settings.kitchenPin));
  const [kitchenPin, setKitchenPin] = useState('');
  const [pinSaving, setPinSaving] = useState(false);
  const [pinMsg, setPinMsg] = useState<string | null>(null);

  const handlePinSave = async () => {
    if (!/^\d{4,6}$/.test(kitchenPin)) {
      setPinMsg('Must be 4–6 digits');
      return;
    }
    setPinSaving(true);
    setPinMsg(null);
    try {
      await updateSettings({ kitchenPin });
      setKitchenPin('');
      setHasPin(true);
      void refresh();   // so the card still says a PIN is set after switching tabs
      setPinMsg('Saved ✓');
      setTimeout(() => setPinMsg(null), 2500);
    } catch (e) {
      setPinMsg(e instanceof Error ? e.message : 'Failed');
    } finally {
      setPinSaving(false);
    }
  };

  return (
    <SectionCard title="Kitchen">
      <p className="mb-4 text-xs text-ink/50">
        The whole kitchen shares one PIN (4–6 digits). Kitchen staff open the Kitchen tab on the login page and enter it.
        {' '}<b className={hasPin ? 'text-green-700' : 'text-ink/70'}>{hasPin ? 'A PIN is set.' : 'No PIN yet.'}</b>
      </p>
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <F label={hasPin ? 'New Kitchen PIN' : 'Kitchen PIN'}>
            <input
              type="password"
              value={kitchenPin}
              onChange={e => setKitchenPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={hasPin ? 'Enter new PIN' : 'Enter a PIN'}
              autoComplete="new-password"
              className={inp}
            />
          </F>
        </div>
        <div className="flex flex-col items-end gap-1 pb-0.5">
          <button
            onClick={() => void handlePinSave()}
            disabled={pinSaving || !kitchenPin}
            className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand/90 disabled:opacity-40"
          >
            {pinSaving ? 'Saving…' : hasPin ? 'Change PIN' : 'Set PIN'}
          </button>
          {pinMsg && (
            <p className={`text-[10px] font-semibold ${pinMsg.startsWith('Saved') ? 'text-green-600' : 'text-red-500'}`}>
              {pinMsg}
            </p>
          )}
        </div>
      </div>
    </SectionCard>
  );
}

// ── Cashier permissions ───────────────────────────────────────────────────────
// Phase 5 · Batch 7 (P4-CATALOG-09): the POS tells cashiers to ask the admin for the discount
// permission, but nothing let the admin grant it. The rule already exists on the server
// (GET/PATCH /orders/discount-policy, enforced on every order): cashiers may discount up to this
// % of the bill; 0 = cashiers cannot discount. It applies to every cashier of the hotel.

function CashierPermissionsCard() {
  const [value, setValue]   = useState<string>('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg]       = useState<string | null>(null);

  useEffect(() => {
    fetchDiscountPolicy()
      .then(p => { setValue(String(p.maxCashierDiscountPercent ?? 0)); setLoaded(true); })
      .catch(() => setMsg('Could not load the cashier discount limit'));
  }, []);

  const save = async () => {
    const n = Number(value);
    if (value.trim() === '' || !Number.isFinite(n) || n < 0 || n > 100) {
      setMsg('Enter a percentage from 0 to 100');
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const r = await updateDiscountPolicy(n);
      setValue(String(r.maxCashierDiscountPercent));
      setMsg('Saved ✓');
      setTimeout(() => setMsg(null), 2500);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const pct = Number(value) || 0;
  return (
    <SectionCard title="Cashier Permissions">
      <F label="Cashier discount limit (% of bill)">
        <input
          type="number" min={0} max={100} step={1}
          value={value}
          disabled={!loaded}
          onChange={e => setValue(e.target.value)}
          className={inp}
        />
      </F>
      <p className="mt-2 text-xs text-ink/50">
        {pct > 0
          ? `Cashiers can apply a discount of up to ${pct}% of the bill. The server refuses anything above it.`
          : 'Cashiers cannot apply discounts (0%). Set a percentage to grant the discount permission to all cashiers.'}
        {' '}Admins can always discount.
      </p>
      <SaveRow onSave={() => void save()} saving={saving} msg={msg} />
    </SectionCard>
  );
}

// ── Order flow: pay before kitchen ────────────────────────────────────────────

function OrderFlowCard({ settings, refresh }: { settings: Settings; refresh: () => Promise<void> }) {
  const [on, setOn] = useState(settings.payBeforeKitchen ?? false);
  const { save, saving, msg } = useSave(refresh);
  return (
    <SectionCard title="Order Flow">
      <label className="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={on}
          onChange={e => setOn(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-brand"
        />
        <span>
          <span className="block text-sm font-medium text-ink">Pay before kitchen</span>
          <span className="mt-0.5 block text-xs text-ink/55">
            Orders go to the kitchen only after the customer pays. Unpaid orders (counter, waiter,
            QR cash) wait in Pending Bills with no KOT; taking payment sends them to the kitchen.
            Online-paid and Swiggy/Zomato orders are not affected.
          </span>
        </span>
      </label>
      <SaveRow onSave={() => void save({ payBeforeKitchen: on })} saving={saving} msg={msg} />
    </SectionCard>
  );
}

// ── PrintersSection ───────────────────────────────────────────────────────────

type PrinterDraft = {
  printerWidth: '58mm' | '80mm';
  printerMode: 'single' | 'dual';
  cashierPrinterAddress: string;
  kitchenPrinterAddress: string;
  kotAutoPrint: boolean;
};

function toPrinterDraft(s: Settings): PrinterDraft {
  return {
    printerWidth: s.printerWidth ?? '80mm',
    printerMode: s.printerMode ?? 'single',
    cashierPrinterAddress: s.cashierPrinterAddress ?? '',
    kitchenPrinterAddress: s.kitchenPrinterAddress ?? '',
    kotAutoPrint: s.kotAutoPrint ?? true,
  };
}

function PrintersSection({ settings, refresh }: { settings: Settings; refresh: () => Promise<void> }) {
  const { d, setD, markSent } = useSettingsDraft<PrinterDraft>(settings, toPrinterDraft);
  const { save, saving, msg, fail } = useSave(refresh, markSent);
  const [devices, setDevices] = useState<PrinterDeviceStatus[]>([]);
  const [devicesError, setDevicesError] = useState<string | null>(null);

  useEffect(() => {
    fetchPrinterDevices()
      .then(d => { setDevices(d); setDevicesError(null); })
      .catch(() => setDevicesError('Failed to load printer devices'));
  }, []);

  const modeBtn = (field: 'printerWidth' | 'printerMode', val: string, label: string) => {
    const current = d[field];
    return (
      <button
        onClick={() => setD(p => ({ ...p, [field]: val }))}
        className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ${
          current === val ? 'bg-brand text-white' : 'text-ink/50 hover:bg-ink/5'
        }`}
      >
        {label}
      </button>
    );
  };

  return (
    <div className="space-y-5">
      <SectionCard title="Printer Configuration">
        <div className="grid grid-cols-2 gap-4">
          <F label="Paper Width">
            <div className="flex rounded-lg border border-border p-0.5">
              {modeBtn('printerWidth', '58mm', '58 mm')}
              {modeBtn('printerWidth', '80mm', '80 mm')}
            </div>
          </F>
          <F label="Printer Mode">
            <div className="flex rounded-lg border border-border p-0.5">
              {modeBtn('printerMode', 'single', 'Single')}
              {modeBtn('printerMode', 'dual', 'Dual')}
            </div>
          </F>
          <F label="Cashier Printer (BT MAC)">
            <input
              value={d.cashierPrinterAddress}
              onChange={e => setD(p => ({ ...p, cashierPrinterAddress: e.target.value }))}
              placeholder="00:11:22:33:44:55"
              className={`${inp} font-mono`}
            />
          </F>
          <F label="Kitchen Printer (BT MAC)">
            <input
              value={d.kitchenPrinterAddress}
              onChange={e => setD(p => ({ ...p, kitchenPrinterAddress: e.target.value }))}
              placeholder="00:11:22:33:44:55"
              className={`${inp} font-mono`}
            />
          </F>
        </div>
        <label className="mt-4 flex cursor-pointer items-center gap-2.5">
          <input
            type="checkbox"
            checked={d.kotAutoPrint}
            onChange={e => setD(p => ({ ...p, kotAutoPrint: e.target.checked }))}
            className="h-4 w-4 accent-brand"
          />
          <span className="text-xs text-ink/70">Auto-print KOT on new order</span>
        </label>
        <SaveRow
          onSave={() => {
            const bad = [['Cashier', d.cashierPrinterAddress], ['Kitchen', d.kitchenPrinterAddress]]
              .find(([, a]) => a.trim() !== '' && !BT_MAC.test(a.trim()));
            if (bad) { fail(`${bad[0]} printer: enter a Bluetooth address like 00:11:22:33:44:55`); return; }
            void save({ ...d, cashierPrinterAddress: d.cashierPrinterAddress.trim(), kitchenPrinterAddress: d.kitchenPrinterAddress.trim() });
          }}
          saving={saving}
          msg={msg}
        />
      </SectionCard>

      <OrderFlowCard settings={settings} refresh={refresh} />

      <SectionCard title="Live Printer Status">
        <div className="mb-4 flex items-center justify-between">
          <p className="text-xs text-ink/50">Registered printer devices and their current connection status.</p>
          <button
            onClick={() => fetchPrinterDevices().then(d => { setDevices(d); setDevicesError(null); }).catch(() => setDevicesError('Failed to load printer devices'))}
            className="flex items-center gap-1.5 text-[11px] text-ink/40 hover:text-ink/70"
          >
            <RefreshCw size={11} /> Refresh
          </button>
        </div>
        {devicesError && (
          <div className="mb-3 rounded-lg border border-brand/20 bg-brand/10 px-4 py-2.5 text-xs text-brand">
            {devicesError}
          </div>
        )}
        {devices.length === 0 && !devicesError ? (
          <p className="py-6 text-center text-xs text-ink/30">No printer devices registered yet.</p>
        ) : (
          <div className="space-y-2">
            {devices.map(dev => (
              <div key={dev._id} className="flex items-center gap-4 rounded-lg border border-border px-4 py-3">
                <span className={`h-2 w-2 shrink-0 rounded-full ${dev.online ? 'bg-green-500' : 'bg-red-400'}`} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-ink">
                    {dev.printerName ?? dev.deviceId ?? 'Unknown device'}
                  </p>
                  <p className="text-[10px] capitalize text-ink/40">{dev.printerRole} printer</p>
                </div>
                {dev.online ? (
                  <span className="flex shrink-0 items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-700">
                    <Wifi size={10} /> Online
                  </span>
                ) : (
                  <span className="flex shrink-0 items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-600">
                    <WifiOff size={10} /> Offline
                  </span>
                )}
                {dev.lastHeartbeat && (
                  <span className="shrink-0 text-[10px] text-ink/30">
                    {new Date(dev.lastHeartbeat).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

// ── LoyaltySection ────────────────────────────────────────────────────────────

const LOYALTY_DEFAULTS: LoyaltySettings = {
  rewardName: 'Points',
  pointsPerHundredRupees: 10,
  minimumRedeemPoints: 50,
  maximumRedeemPercent: 20,
  pointValueInPaisa: 100,
  expiryDays: 365,
  roundingRule: 'floor',
  calculationBase: 'before_gst',
  maxEarnPointsPerBill: 0,
  tierThresholds: { silver: 5000, gold: 15000, platinum: 30000 },
};

function OrgLoyaltyCard({ settings, refresh }: { settings: Settings; refresh: () => Promise<void> }) {
  const [orgLoyalty, setOrgLoyalty] = useState<boolean>(settings.features?.orgLoyalty ?? false);
  const [toggling, setToggling] = useState(false);
  const [toggleMsg, setToggleMsg] = useState<string | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchLoading, setBranchLoading] = useState(false);
  const [branchSaving, setBranchSaving] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setOrgLoyalty(settings.features?.orgLoyalty ?? false);
  }, [settings.features?.orgLoyalty]);

  useEffect(() => {
    setBranchLoading(true);
    fetchBranches()
      .then(r => setBranches(r.branches))
      .catch(() => setBranches([]))
      .finally(() => setBranchLoading(false));
  }, []);

  const handleOrgLoyaltyToggle = async () => {
    setToggling(true);
    setToggleMsg(null);
    try {
      const next = !orgLoyalty;
      await updateOrgLoyaltySetting(next);
      setOrgLoyalty(next);
      await refresh();
      setToggleMsg('Saved ✓');
      setTimeout(() => setToggleMsg(null), 2500);
    } catch (e) {
      setToggleMsg(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setToggling(false);
    }
  };

  const handleBranchToggle = async (branchId: string, current: boolean) => {
    setBranchSaving(p => ({ ...p, [branchId]: true }));
    try {
      await updateBranchOrgLoyaltyEnabled(branchId, !current);
      setBranches(prev => prev.map(b =>
        b._id === branchId
          ? { ...b, features: { ...b.features, orgLoyaltyEnabled: !current } }
          : b,
      ));
    } catch {
      // silent — UI stays at previous state
    } finally {
      setBranchSaving(p => ({ ...p, [branchId]: false }));
    }
  };

  return (
    <SectionCard title="Organization Loyalty">
      <p className="mb-4 text-xs text-ink/60">
        These settings control loyalty earning and redemption across participating branches.
      </p>

      {/* Master toggle */}
      <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
        <div>
          <p className="text-sm font-medium text-ink">Enable Organization Loyalty</p>
          <p className="mt-0.5 text-[11px] text-ink/50">
            Master switch — disabling this stops all org-loyalty earning and redemption at every branch.
          </p>
        </div>
        <button
          onClick={() => void handleOrgLoyaltyToggle()}
          disabled={toggling}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none disabled:opacity-40 ${orgLoyalty ? 'bg-brand' : 'bg-border'}`}
          aria-label={orgLoyalty ? 'Disable organization loyalty' : 'Enable organization loyalty'}
        >
          <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${orgLoyalty ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>
      {toggleMsg && (
        <p className={`mt-1 text-xs font-medium ${toggleMsg.startsWith('Saved') ? 'text-green-600' : 'text-red-500'}`}>
          {toggleMsg}
        </p>
      )}

      {/* Per-branch participation */}
      <div className="mt-4">
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-ink/40">Branch Participation</p>
        {branchLoading ? (
          <p className="text-xs text-ink/40">Loading branches…</p>
        ) : branches.length === 0 ? (
          <p className="text-xs text-ink/40">No branches found.</p>
        ) : (
          <div className="space-y-2">
            {branches.map(b => {
              const participating = b.features?.orgLoyaltyEnabled !== false;
              const isSaving = branchSaving[b._id] ?? false;
              return (
                <div key={b._id} className="flex items-center justify-between rounded-lg border border-border px-4 py-2.5">
                  <div>
                    <p className="text-sm font-medium text-ink">{b.branchName || b.hotelName}</p>
                    {b.branchCode && (
                      <p className="text-[10px] text-ink/40">{b.branchCode}</p>
                    )}
                  </div>
                  <button
                    onClick={() => void handleBranchToggle(b._id, participating)}
                    disabled={isSaving || !orgLoyalty}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none disabled:opacity-40 ${participating ? 'bg-brand' : 'bg-border'}`}
                    aria-label={participating ? `Disable org loyalty for ${b.branchName}` : `Enable org loyalty for ${b.branchName}`}
                  >
                    <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${participating ? 'translate-x-4' : 'translate-x-0'}`} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {!orgLoyalty && branches.length > 0 && (
          <p className="mt-2 text-[11px] text-amber-600">
            Enable organization loyalty above to allow branches to participate.
          </p>
        )}
      </div>
    </SectionCard>
  );
}

const toLoyaltyDraft = (s: Settings): LoyaltySettings => ({ ...LOYALTY_DEFAULTS, ...(s.loyaltySettings ?? {}) });

function LoyaltySection({ settings, refresh }: { settings: Settings; refresh: () => Promise<void> }) {
  const { d, setD, markSent, discard } = useSettingsDraft<LoyaltySettings>(settings, toLoyaltyDraft);
  const onSent = useCallback((data: Partial<Settings>) => markSent(data.loyaltySettings ?? {}), [markSent]);
  const { save, saving, msg } = useSave(refresh, onSent);

  const enabled = settings.features?.loyaltyProgram;
  const loyaltyInherited = isInherited(settings, 'loyaltySettings');
  const resetLoyalty = async () => { await resetInheritedFields(['loyaltySettings']); discard(); await refresh(); };
  const isHQ = settings.features?.multiBranch && !settings.isOrgBranch;

  return (
    <div className="space-y-5">
      {!enabled && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-700">
          Loyalty Program is not enabled. Contact your Super Admin to activate it. You can pre-configure settings below.
        </div>
      )}
      <SectionCard
        title="Loyalty Program Settings"
        badge={loyaltyInherited ? <InheritedBadge onReset={() => void resetLoyalty()} /> : undefined}
      >
        <div className="grid grid-cols-2 gap-4">
          <F label="Reward Name">
            <input value={d.rewardName} onChange={e => setD(p => ({ ...p, rewardName: e.target.value }))} placeholder="Points" className={inp} />
          </F>
          <F label="Points per ₹100 Spent">
            <input type="number" min={1} value={d.pointsPerHundredRupees} onChange={e => setD(p => ({ ...p, pointsPerHundredRupees: Number(e.target.value) }))} className={inp} />
          </F>
          <F label="Minimum Redeem Points">
            <input type="number" min={0} value={d.minimumRedeemPoints} onChange={e => setD(p => ({ ...p, minimumRedeemPoints: Number(e.target.value) }))} className={inp} />
          </F>
          <F label="Max Redeem % of Bill">
            <input type="number" min={0} max={100} value={d.maximumRedeemPercent} onChange={e => setD(p => ({ ...p, maximumRedeemPercent: Number(e.target.value) }))} className={inp} />
          </F>
          <F label="Point Value (paise per point)">
            <input type="number" min={1} value={d.pointValueInPaisa} onChange={e => setD(p => ({ ...p, pointValueInPaisa: Number(e.target.value) }))} className={inp} />
          </F>
          <F label="Expiry Days (0 = never expire)">
            <input type="number" min={0} value={d.expiryDays} onChange={e => setD(p => ({ ...p, expiryDays: Number(e.target.value) }))} className={inp} />
          </F>
          <F label="Rounding Rule">
            <select value={d.roundingRule} onChange={e => setD(p => ({ ...p, roundingRule: e.target.value as LoyaltySettings['roundingRule'] }))} className={inp}>
              <option value="floor">Floor (round down)</option>
              <option value="round">Round (nearest)</option>
              <option value="ceil">Ceil (round up)</option>
            </select>
          </F>
          <F label="Points Calculated On">
            <select value={d.calculationBase} onChange={e => setD(p => ({ ...p, calculationBase: e.target.value as LoyaltySettings['calculationBase'] }))} className={inp}>
              <option value="before_gst">Bill before GST</option>
              <option value="after_gst">Bill after GST</option>
            </select>
          </F>
          <F label="Max Earn Points Per Bill (0 = unlimited)">
            <input type="number" min={0} value={d.maxEarnPointsPerBill ?? 0} onChange={e => setD(p => ({ ...p, maxEarnPointsPerBill: Number(e.target.value) }))} className={inp} />
          </F>
        </div>
        <div className="mt-4">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-ink/40">Tier Thresholds (Lifetime Spend in ₹)</p>
          <div className="grid grid-cols-3 gap-4">
            <F label="Silver tier (₹)">
              <input type="number" min={0} value={d.tierThresholds?.silver ?? 5000} onChange={e => setD(p => ({ ...p, tierThresholds: { ...p.tierThresholds, silver: Number(e.target.value) } }))} className={inp} />
            </F>
            <F label="Gold tier (₹)">
              <input type="number" min={0} value={d.tierThresholds?.gold ?? 15000} onChange={e => setD(p => ({ ...p, tierThresholds: { ...p.tierThresholds, gold: Number(e.target.value) } }))} className={inp} />
            </F>
            <F label="Platinum tier (₹)">
              <input type="number" min={0} value={d.tierThresholds?.platinum ?? 30000} onChange={e => setD(p => ({ ...p, tierThresholds: { ...p.tierThresholds, platinum: Number(e.target.value) } }))} className={inp} />
            </F>
          </div>
        </div>
        <SaveRow onSave={() => void save({ loyaltySettings: d })} saving={saving} msg={msg} />
      </SectionCard>

      {isHQ && <OrgLoyaltyCard settings={settings} refresh={refresh} />}
    </div>
  );
}

// ── FeaturesSection ───────────────────────────────────────────────────────────

const FEATURE_LABELS: Record<string, string> = {
  payment: 'Payment Processing',
  reservations: 'Reservations',
  customerChat: 'Customer Chat',
  qrOrdering: 'QR Ordering',
  expenses: 'Expenses Tracking',
  reports: 'Reports & Analytics',
  tables: 'Table Management',
  ingredients: 'Ingredients',
  waste: 'Waste Tracking',
  aggregator: 'Aggregator Integration',
  tableSessions: 'Table Sessions',
  customerIdentification: 'Customer Identification',
  customerDatabase: 'Customer Database',
  loyaltyProgram: 'Loyalty Program',
  birthdayOffers: 'Birthday Offers',
  whatsappNotifications: 'WhatsApp Alerts',
  smsNotifications: 'SMS Alerts',
  digitalReceipts: 'Digital Receipts',
  customerOrderHistory: 'Order History',
  marketingCampaigns: 'Marketing Campaigns',
  // Phase 5 · Batch 7 (P4-CATALOG-13): the rest of the hotel's flags were not shown at all
  shift: 'Shift Management',
  kiosk: 'Kiosk Mode',
  ai: 'AI Suite',
  supplyChain: 'Supply Chain (purchasing)',
  tally: 'Tally Sync',
  multiBranch: 'Multi-Branch',
  orgLoyalty: 'Shared Loyalty (all branches)',
};

// Any flag the server sends that has no label yet is still listed, by its key
function featureRows(flags: Record<string, unknown>): [string, string][] {
  const extra = Object.keys(flags)
    .filter(k => !(k in FEATURE_LABELS) && (typeof flags[k] === 'boolean' || typeof flags[k] === 'string'))
    .map(k => [k, k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase())] as [string, string]);
  return [...Object.entries(FEATURE_LABELS), ...extra];
}

const PLAN_LABELS: Record<string, string> = {
  trial: 'Free Trial',
  starter: 'Starter',
  professional: 'Professional',
  enterprise: 'Enterprise',
};

function FeaturesSection({ settings }: { settings: Settings }) {
  const [sub, setSub] = useState<SubscriptionInfo | null>(null);
  const [subError, setSubError] = useState(false);

  useEffect(() => {
    fetchSubscription()
      .then(s => { setSub(s); setSubError(false); })
      .catch(() => setSubError(true));
  }, []);

  const flags = settings.features;

  return (
    <div className="space-y-5">
      <SectionCard title="Subscription">
        {sub ? (
          <div className="flex items-start gap-6">
            <div className="flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-ink/40">Current Plan</p>
              <p className="mt-1 text-xl font-bold text-ink">
                {PLAN_LABELS[sub.subscriptionType] ?? sub.subscriptionType}
              </p>
              <p className={`mt-1 text-xs font-semibold ${sub.isExpired ? 'text-red-500' : 'text-green-600'}`}>
                {sub.isExpired ? 'Subscription expired' : `${sub.daysRemaining} days remaining`}
              </p>
            </div>
            {(sub.trialEndDate ?? sub.subscriptionEndDate) && (
              <div className="text-right">
                <p className="text-[10px] text-ink/40">{sub.trialEndDate ? 'Trial ends' : 'Renews'}</p>
                <p className="mt-0.5 text-sm font-semibold text-ink">
                  {new Date((sub.trialEndDate ?? sub.subscriptionEndDate) as string).toLocaleDateString('en-IN', {
                    day: 'numeric', month: 'short', year: 'numeric',
                  })}
                </p>
              </div>
            )}
          </div>
        ) : subError ? (
          <p className="text-xs text-red-500">Unable to load subscription. Please refresh.</p>
        ) : (
          <p className="text-xs text-ink/30">Loading subscription…</p>
        )}
      </SectionCard>

      <SectionCard title="Feature Flags">
        <p className="mb-4 text-xs text-ink/40">
          These features are enabled or disabled by the Super Admin. Contact support to request changes.
        </p>
        {flags ? (
          <div className="grid grid-cols-2 gap-2">
            {featureRows(flags as Record<string, unknown>).map(([key, label]) => {
              const raw = (flags as Record<string, unknown>)[key];
              const isEnum = key === 'customerIdentification';
              const enabled = typeof raw === 'boolean' ? raw : (raw !== undefined && raw !== 'disabled');
              return (
                <div key={key} className="flex items-center gap-2.5 rounded-lg border border-border px-3 py-2">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${enabled ? 'bg-green-500' : 'bg-ink/15'}`} />
                  <span className="min-w-0 flex-1 truncate text-xs text-ink/70">{label}</span>
                  {isEnum && raw ? (
                    <span className="shrink-0 font-mono text-[9px] text-ink/40">{String(raw)}</span>
                  ) : (
                    <span className={`shrink-0 text-[10px] font-bold ${enabled ? 'text-green-600' : 'text-ink/25'}`}>
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg bg-ink/[0.03] py-8 text-center">
            <p className="text-xs text-ink/40">
              Feature flag details are managed by the Super Admin<br />and are not exposed in this panel.
            </p>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

// ── SecuritySection ───────────────────────────────────────────────────────────

function SecuritySection({ settings }: { settings: Settings }) {
  const [devices, setDevices] = useState<SessionDevice[]>([]);
  const [devLoading, setDevLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const loadDevices = useCallback(async () => {
    setDevLoading(true);
    try {
      const d = await fetchSessionDevices();
      setDevices(d);
    } catch {
      setDevices([]);
    } finally {
      setDevLoading(false);
    }
  }, []);

  useEffect(() => { void loadDevices(); }, [loadDevices]);

  const handleLogoutOne = async (id: string) => {
    try {
      await logoutDevice(id);
      setDevices(prev => prev.filter(d => d._id !== id));
    } catch {
      setNotice('Failed to log out device. Please try again.');
      setTimeout(() => setNotice(null), 3000);
    }
  };

  const handleLogoutAll = async () => {
    try {
      await logoutAllDevices();
      setDevices([]);
      setNotice('All sessions have been logged out.');
      setTimeout(() => setNotice(null), 4000);
    } catch {
      setNotice('Failed to log out all sessions. Please try again.');
      setTimeout(() => setNotice(null), 3000);
    }
  };

  // ── Change password ──
  const [curPwd, setCurPwd]   = useState('');
  const [newPwd, setNewPwd]   = useState('');
  const [newPwd2, setNewPwd2] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdMsg, setPwdMsg]   = useState<{ ok: boolean; text: string } | null>(null);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    if (newPwd !== newPwd2) { setPwdMsg({ ok: false, text: 'The two new passwords do not match.' }); return; }
    if (newPwd.length < 8 || !/[A-Za-z]/.test(newPwd) || !/\d/.test(newPwd)) {
      setPwdMsg({ ok: false, text: 'Use at least 8 characters with letters and numbers.' }); return;
    }
    setPwdBusy(true);
    try {
      await changePassword(curPwd, newPwd);
      setCurPwd(''); setNewPwd(''); setNewPwd2('');
      setPwdMsg({ ok: true, text: 'Password changed. Use the new password next time you sign in.' });
    } catch (err) {
      setPwdMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not change the password.' });
    } finally {
      setPwdBusy(false);
    }
  };

  const fmtTime = (ts: string | null) => {
    if (!ts) return '—';
    return new Date(ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="space-y-5">
      {notice && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">{notice}</div>
      )}

      <SectionCard title="Active Sessions">
        <div className="mb-4 flex items-center justify-between">
          <p className="text-xs text-ink/50">Devices connected to this hotel account.</p>
          <div className="flex items-center gap-2">
            <button onClick={() => void loadDevices()} className="flex items-center gap-1.5 text-[11px] text-ink/40 hover:text-ink/70">
              <RefreshCw size={11} /> Refresh
            </button>
            {devices.length > 0 && (
              <button
                onClick={() => void handleLogoutAll()}
                className="flex items-center gap-1.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-100"
              >
                <LogOut size={11} /> Logout All
              </button>
            )}
          </div>
        </div>
        {devLoading ? (
          <p className="py-6 text-center text-xs text-ink/30">Loading…</p>
        ) : devices.length === 0 ? (
          <p className="py-6 text-center text-xs text-ink/30">No active sessions.</p>
        ) : (
          <div className="divide-y divide-border/60 rounded-lg border border-border">
            {devices.map(dev => (
              <div key={dev._id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs font-semibold text-ink">
                    {dev.deviceId ? (dev.deviceId.length > 16 ? `${dev.deviceId.slice(0, 16)}…` : dev.deviceId) : 'Unknown device'}
                  </p>
                  <p className="text-[10px] text-ink/40">Last seen: {fmtTime(dev.lastSeen)}</p>
                </div>
                {dev.online && (
                  <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-700">
                    Online
                  </span>
                )}
                <button
                  onClick={() => void handleLogoutOne(dev._id)}
                  className="flex shrink-0 items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-[11px] text-red-500 hover:bg-red-50"
                >
                  <LogOut size={10} /> Logout
                </button>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard title="Change Password">
        <form onSubmit={e => void handleChangePassword(e)} className="max-w-md space-y-3">
          {[
            { id: 'cur-pwd',  label: 'Current password',     value: curPwd,  set: setCurPwd,  auto: 'current-password' },
            { id: 'new-pwd',  label: 'New password',         value: newPwd,  set: setNewPwd,  auto: 'new-password' },
            { id: 'new-pwd2', label: 'New password (again)', value: newPwd2, set: setNewPwd2, auto: 'new-password' },
          ].map(f => (
            <div key={f.id}>
              <label htmlFor={f.id} className="mb-1 block text-xs font-medium text-ink/60">{f.label}</label>
              <PasswordField id={f.id} value={f.value} onChange={f.set} autoComplete={f.auto} />
            </div>
          ))}
          <p className="text-[11px] text-ink/45">At least 8 characters, with letters and numbers.</p>
          {pwdMsg && (
            <p className={`rounded-lg border px-3 py-2 text-xs ${pwdMsg.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-red-100 bg-red-50 text-red-600'}`}>{pwdMsg.text}</p>
          )}
          <button type="submit" disabled={pwdBusy}
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand/90 disabled:opacity-60">
            {pwdBusy ? 'Saving…' : 'Change password'}
          </button>
        </form>
        <p className="mt-4 text-xs text-ink/45">
          Forgot your current password? Sign out and use <b>Forgot password?</b> on the sign-in page — DinePOS support will reset it
          {settings.phone ? <> and contact you on <b>{settings.phone}</b></> : null}.
        </p>
      </SectionCard>
    </div>
  );
}

// ── Tab configuration ─────────────────────────────────────────────────────────

type Tab = 'profile' | 'legal' | 'staff' | 'printers' | 'loyalty' | 'features' | 'security';

interface TabDef {
  id: Tab;
  label: string;
  Icon: LucideIcon;
}

const TABS: TabDef[] = [
  { id: 'profile',  label: 'Profile',   Icon: User },
  { id: 'legal',    label: 'Legal',     Icon: Building2 },
  { id: 'staff',    label: 'Staff',     Icon: Users },
  { id: 'printers', label: 'Printers',  Icon: Printer },
  { id: 'loyalty',  label: 'Loyalty',   Icon: Heart },
  { id: 'features', label: 'Features',  Icon: Flag },
  { id: 'security', label: 'Security',  Icon: Shield },
];

// ── SettingsPage ──────────────────────────────────────────────────────────────

export function SettingsPage() {
  const { settings, refresh, error: loadError, loading: settingsLoading } = useSettings();
  // ?tab=staff (etc.) opens that tab (the Get started steps link there)
  const [tab, setTab] = useState<Tab>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    return TABS.some(x => x.id === t) ? (t as Tab) : 'profile';
  });
  // A link to /settings?tab=… while already on Settings (the setup guide's buttons) switches tab too.
  const location = useLocation();
  const navigate = useNavigate();
  const firstLocation = useState(location.key)[0];
  useEffect(() => {
    if (location.key === firstLocation) return;
    const t = new URLSearchParams(location.search).get('tab');
    setTab(TABS.some(x => x.id === t) ? (t as Tab) : 'profile');
  }, [location.key, location.search, firstLocation]);

  // Phase 5 · Batch 7 (P4-CATALOG-10): only the first load shows the placeholder. A reload after
  // Save kept unmounting the section, so its "Saved ✓" confirmation was never seen.
  if (!settings) {
    // A failed load used to leave "Loading settings…" on screen for ever.
    if (loadError && !settingsLoading) {
      return (
        <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-sm font-semibold text-ink">Couldn't load settings</p>
          <p className="max-w-sm text-sm text-ink/60">{loadError}</p>
          <button
            type="button"
            onClick={() => void refresh()}
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
          >
            Try again
          </button>
        </div>
      );
    }
    return (
      <div className="flex h-full items-center justify-center text-sm text-ink/30">
        Loading settings…
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-mist">
      {/* Title and section tabs across the top */}
      <div className="shrink-0 border-b border-border bg-canvas px-6 pt-4">
        <h1 className="text-xl font-semibold text-ink">Settings</h1>
        <nav aria-label="Settings sections" className="-mb-px mt-2 overflow-x-auto">
          <ul className="flex gap-1">
            {TABS.map(({ id, label, Icon }) => (
              <li key={id}>
                <button
                  onClick={() => { setTab(id); navigate(id === 'profile' ? '/settings' : `/settings?tab=${id}`, { replace: true }); }}
                  data-coach={`tab-${id}`}
                  aria-current={tab === id ? 'page' : undefined}
                  className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                    tab === id
                      ? 'border-brand text-brand'
                      : 'border-transparent text-ink/55 hover:text-ink'
                  }`}
                >
                  <Icon size={15} />
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      {/* Content pane */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-4xl">
          {tab === 'profile'  && <ProfileSection  settings={settings} refresh={refresh} />}
          {tab === 'legal'    && <LegalSection    settings={settings} refresh={refresh} />}
          {tab === 'staff'    && <StaffSection settings={settings} refresh={refresh} />}
          {tab === 'printers' && <PrintersSection settings={settings} refresh={refresh} />}
          {tab === 'loyalty'  && <LoyaltySection  settings={settings} refresh={refresh} />}
          {tab === 'features' && <FeaturesSection settings={settings} />}
          {tab === 'security' && <SecuritySection settings={settings} />}
        </div>
      </div>
    </div>
  );
}
