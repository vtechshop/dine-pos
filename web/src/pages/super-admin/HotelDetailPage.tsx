import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, Check, X, Copy, Eye, EyeOff, PauseCircle, PlayCircle, CalendarPlus, CreditCard, Sliders, Settings, FileText, Activity, Pencil, KeyRound } from 'lucide-react';
import {
  getHotel, approveHotel, rejectHotel, suspendHotel, activateHotel, extendTrial, resetHotelPassword,
  getStandardPrice, setHotelSaasPrice,
  updateFeatures, setPlan, setTrial, updateHotelSettings, updateHotelNote,
  type Hotel, type ApproveResponse, type HotelSettingsPayload,
} from '../../api/superAdmin';
import { Spinner } from '../../components/ui/Spinner';
import { SAConfirm } from '../../components/ui/SAShared';
import { OwnerSetupCard } from './OwnerSetupCard';

const STATUS_BADGE: Record<string, string> = {
  pending:   'bg-amber-50 text-amber-700 border-amber-200',
  trial:     'bg-blue-50 text-blue-700 border-blue-200',
  active:    'bg-green-50 text-green-700 border-green-200',
  suspended: 'bg-red-50 text-red-700 border-red-200',
  rejected:  'bg-gray-100 text-gray-600 border-gray-200',
  expired:   'bg-gray-100 text-gray-500 border-gray-200',
};

// Boolean-only flags (customerIdentification is a string enum — handled separately)
type BoolFeatureKey = { [K in keyof Hotel['features']]: Hotel['features'][K] extends boolean ? K : never }[keyof Hotel['features']];

const FEATURE_GROUPS: { section: string; flags: [BoolFeatureKey, string][] }[] = [
  {
    section: 'Core POS',
    flags: [
      ['payment',      'Online Payment'],
      ['reservations', 'Reservations'],
      ['tables',       'Table Management'],
      ['reports',      'Reports'],
      ['expenses',     'Expenses'],
    ],
  },
  {
    section: 'Ordering & Channels',
    flags: [
      ['qrOrdering',   'QR Ordering'],
      ['aggregator',   'Aggregator / Online'],
      ['customerChat', 'Customer Chat'],
    ],
  },
  {
    section: 'Inventory',
    flags: [
      ['ingredients',  'Ingredients'],
      ['waste',        'Waste Tracking'],
    ],
  },
  {
    section: 'Customer & Loyalty',
    flags: [
      ['tableSessions',          'Table Sessions'],
      ['customerDatabase',       'Customer Database'],
      ['loyaltyProgram',         'Loyalty Program'],
      ['birthdayOffers',         'Birthday Offers'],
      ['digitalReceipts',        'Digital Receipts'],
      ['customerOrderHistory',   'Order History'],
      ['marketingCampaigns',     'Marketing Campaigns'],
      ['whatsappNotifications',  'WhatsApp Notifications'],
      ['smsNotifications',       'SMS Notifications'],
    ],
  },
  {
    section: 'Operations',
    flags: [
      ['shift', 'Shift Management'],
      ['kiosk', 'Kiosk Mode'],
      ['ai',    'AI Suite'],
    ],
  },
  {
    // Phase 5 · Batch 7 (P4-SA-06): these gate whole modules and had no switch anywhere
    section: 'Modules',
    flags: [
      ['supplyChain', 'Supply Chain (purchasing)'],
      ['tally',       'Tally Sync'],
      ['multiBranch', 'Multi-Branch'],
    ],
  },
];

// Flat list for the approve modal (core flags only)
const APPROVE_FEATURE_LABELS: [BoolFeatureKey, string][] = [
  ['payment',      'Online Payment'],
  ['reservations', 'Reservations'],
  ['qrOrdering',   'QR Ordering'],
  ['expenses',     'Expenses'],
  ['reports',      'Reports'],
  ['tables',       'Tables'],
  ['ingredients',  'Ingredients'],
  ['waste',        'Waste Tracking'],
  ['aggregator',   'Aggregator'],
  ['shift',        'Shift Management'],
];

type PlanId = 'trial' | 'monthly' | 'quarterly' | 'halfyearly' | 'yearly';

const PLAN_OPTIONS: { id: PlanId; label: string; tier?: 'starter' | 'professional' | 'enterprise'; days?: number }[] = [
  { id: 'trial',      label: 'Trial' },
  { id: 'monthly',    label: 'Monthly',     tier: 'starter',      days: 30  },
  { id: 'quarterly',  label: 'Quarterly',   tier: 'professional', days: 90  },
  { id: 'halfyearly', label: 'Half-Yearly', tier: 'professional', days: 180 },
  { id: 'yearly',     label: 'Yearly',      tier: 'enterprise',   days: 365 },
];

function remainingDays(endDate: string | null): number | null {
  if (!endDate) return null;
  return Math.max(0, Math.ceil((new Date(endDate).getTime() - Date.now()) / 86_400_000));
}

function fmt(d: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="ml-1.5 text-ink/40 hover:text-brand transition"
      title="Copy"
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
    </button>
  );
}

// Login IDs are shown exactly as typed (no capitalising). A pending hotel shows the ID the owner chose.
function adminIdText(hotel: { adminId: string; requestedAdminId?: string }): string {
  if (hotel.adminId) return hotel.adminId;
  return hotel.requestedAdminId ? `${hotel.requestedAdminId} (chosen by owner)` : '—';
}

function CredentialBox({ creds }: { creds: ApproveResponse['credentials'] }) {
  const [showPwd, setShowPwd] = useState(false);
  return (
    <div className="mt-6 rounded-xl border-2 border-green-400 bg-green-50 p-5">
      <p className="mb-3 text-sm font-bold text-green-800">Hotel Credentials — share with the owner now</p>
      <div className="space-y-2 text-sm">
        {[
          { label: 'Admin ID',    value: creds.adminId },
          { label: 'Kitchen PIN', value: creds.kitchenPin },
        ].map(({ label, value }) => (
          <div key={label} className="flex items-center gap-2">
            <span className="w-28 font-medium text-green-700">{label}</span>
            <code className="font-mono text-green-900">{value}</code>
            <CopyButton text={value} />
          </div>
        ))}
        {creds.passwordSetByOwner ? (
          <div className="flex items-center gap-2" data-testid="cred-password-owner">
            <span className="w-28 font-medium text-green-700">Password</span>
            <span className="text-green-900">Set by the owner (not shown)</span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="w-28 font-medium text-green-700">Password</span>
            <code className="font-mono text-green-900">
              {showPwd ? creds.password : '••••••••'}
            </code>
            <button onClick={() => setShowPwd(v => !v)} className="text-green-700 hover:text-green-900 transition">
              {showPwd ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
            <CopyButton text={creds.password} />
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-green-700">These credentials will not be shown again.</p>
    </div>
  );
}

// ── Activity Timeline ─────────────────────────────────────────────────────────

type TLKind = 'info' | 'success' | 'warning' | 'danger' | 'active';
type TLEvent = { date: string | null; label: string; detail?: string; kind: TLKind };

const DOT_COLOR: Record<TLKind, string> = {
  info:    'bg-blue-400',
  success: 'bg-green-500',
  warning: 'bg-amber-400',
  danger:  'bg-red-500',
  active:  'bg-green-500',
};

function buildTimeline(hotel: Hotel): TLEvent[] {
  const now    = new Date();
  const events: TLEvent[] = [];

  events.push({ date: hotel.createdAt, label: 'Application submitted', kind: 'info' });

  if (hotel.status === 'rejected') {
    events.push({ date: hotel.updatedAt || null, label: 'Application rejected', detail: hotel.rejectionReason || undefined, kind: 'danger' });
    return events.sort(byDate);
  }

  if (hotel.approvedAt) {
    events.push({ date: hotel.approvedAt, label: 'Account approved', kind: 'success' });
  }

  if (hotel.trialStartDate) {
    const approvedMs = hotel.approvedAt ? new Date(hotel.approvedAt).getTime() : 0;
    if (Math.abs(new Date(hotel.trialStartDate).getTime() - approvedMs) > 60_000) {
      events.push({ date: hotel.trialStartDate, label: 'Trial period started', kind: 'info' });
    }
  }

  if (hotel.trialEndDate) {
    const past = new Date(hotel.trialEndDate) < now;
    events.push({ date: hotel.trialEndDate, label: past ? 'Trial period ended' : 'Trial ends', kind: past ? 'warning' : 'info' });
  }

  if (hotel.status === 'suspended') {
    events.push({ date: null, label: 'Account suspended', kind: 'danger' });
  } else if (hotel.status === 'expired') {
    events.push({ date: null, label: 'Subscription expired', kind: 'warning' });
  } else if (hotel.status === 'active') {
    events.push({ date: null, label: 'Account active', kind: 'active' });
  }

  return events.sort(byDate);
}

function byDate(a: TLEvent, b: TLEvent): number {
  if (!a.date && !b.date) return 0;
  if (!a.date) return 1;
  if (!b.date) return -1;
  return new Date(a.date).getTime() - new Date(b.date).getTime();
}

// ── Page ─────────────────────────────────────────────────────────────────────

export function HotelDetailPage() {
  const { id }     = useParams<{ id: string }>();
  const navigate   = useNavigate();

  const [hotel,   setHotel]   = useState<Hotel | null>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);

  // Approve
  const [showApprove,    setShowApprove]    = useState(false);
  const [trialDays,      setTrialDays]      = useState(14);
  const [features,       setFeatures]       = useState<Partial<Hotel['features']>>({});
  const [annualPriceStr, setAnnualPriceStr] = useState('');
  const [approving,      setApproving]      = useState(false);
  const [approveError,   setApproveError]   = useState<string | null>(null);
  const [credentials,    setCredentials]    = useState<ApproveResponse['credentials'] | null>(null);
  // Standard yearly price from the server; null = unknown, so the UI shows a neutral label.
  const [standardPrice,  setStandardPrice]  = useState<number | null>(null);
  // Approval succeeded but the custom price did not save (partial success).
  const [pendingPrice,   setPendingPrice]   = useState<number | null>(null);
  const [priceError,     setPriceError]     = useState<string | null>(null);
  const [priceMessage,   setPriceMessage]   = useState<string | null>(null);
  const [savingPrice,    setSavingPrice]    = useState(false);
  const [savingAmount,   setSavingAmount]   = useState<number | null>(null);

  // Reject
  const [showReject,  setShowReject]  = useState(false);
  const [reason,      setReason]      = useState('');
  const [rejecting,   setRejecting]   = useState(false);
  const [rejectError, setRejectError] = useState<string | null>(null);

  // Manage
  const [showSuspend,  setShowSuspend]  = useState(false);
  const [showActivate, setShowActivate] = useState(false);
  const [suspending,   setSuspending]   = useState(false);
  const [activating,   setActivating]   = useState(false);
  const [showExtend,   setShowExtend]   = useState(false);
  const [extending,    setExtending]    = useState(false);
  const [extendDays,   setExtendDays]   = useState(7);
  const [manageError,  setManageError]  = useState<string | null>(null);
  const [showResetPwd, setShowResetPwd] = useState(false);
  const [resettingPwd, setResettingPwd] = useState(false);
  const [newCreds,     setNewCreds]     = useState<{ adminId: string; password: string } | null>(null);

  // Subscription plan
  const [selectedPlan,    setSelectedPlan]    = useState<PlanId | null>(null);
  // Phase 5 · Batch 7 (P4-SA-03): moving a paid hotel to Trial ends its paid plan — confirm first
  const [confirmTrial,    setConfirmTrial]    = useState(false);
  const [planTrialDays,   setPlanTrialDays]   = useState(14);
  const [settingPlan,     setSettingPlan]     = useState(false);
  const [planError,       setPlanError]       = useState<string | null>(null);
  const [planSuccess,     setPlanSuccess]     = useState<string | null>(null);

  // Feature flags
  const [draftFeatures,   setDraftFeatures]   = useState<Hotel['features'] | null>(null);
  const [savingFeatures,  setSavingFeatures]  = useState(false);
  const [featuresError,   setFeaturesError]   = useState<string | null>(null);
  const [featuresSuccess, setFeaturesSuccess] = useState<string | null>(null);

  // Hotel Settings edit
  const [editingSettings,  setEditingSettings]  = useState(false);
  const [settingsForm,     setSettingsForm]     = useState<HotelSettingsPayload>({});
  const [savingSettings,   setSavingSettings]   = useState(false);
  const [settingsError,    setSettingsError]    = useState<string | null>(null);
  const [settingsSuccess,  setSettingsSuccess]  = useState<string | null>(null);

  // Internal Notes
  const [note,        setNote]        = useState('');
  const [savingNote,  setSavingNote]  = useState(false);
  const [noteError,   setNoteError]   = useState<string | null>(null);
  const [noteSuccess, setNoteSuccess] = useState<string | null>(null);
  const [notedAt,     setNotedAt]     = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    getHotel(id)
      .then(h => {
        setHotel(h);
        setFeatures(h.features);
        setDraftFeatures(h.features);
        setNote(h.saNote ?? '');
        setNotedAt(h.saNotedAt ?? null);
      })
      .catch(err => setError(err instanceof Error ? err.message : 'Failed to load hotel'))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    if (!showApprove || standardPrice !== null) return;
    getStandardPrice()
      .then(r => { if (Number.isFinite(r.annualPrice)) setStandardPrice(r.annualPrice); })
      .catch(() => { /* keep the neutral "standard annual price" label */ });
  }, [showApprove, standardPrice]);

  // While an approval or custom-price save is in flight, or a price is still unsaved,
  // ask before the tab is closed or reloaded: leaving then would drop the price save.
  const priceSaveAtRisk = approving || savingPrice || pendingPrice !== null;
  useEffect(() => {
    if (!priceSaveAtRisk) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [priceSaveAtRisk]);

  const standardLabel = standardPrice !== null
    ? `the standard ₹${standardPrice.toLocaleString('en-IN')}/year`
    : 'the standard annual price';

  // Saves a custom price through the existing saas-price endpoint, which reuses
  // the hotel's Razorpay plan when the price is unchanged.
  async function saveCustomPrice(hotelId: string, price: number) {
    setSavingPrice(true);
    setSavingAmount(price);
    setPriceError(null);
    try {
      await setHotelSaasPrice(hotelId, price);
      setPendingPrice(null);
      setPriceMessage(`Custom price ₹${price.toLocaleString('en-IN')}/year saved.`);
    } catch (err) {
      setPendingPrice(price);
      setPriceError(err instanceof Error ? err.message : 'Could not save the custom price');
    } finally {
      setSavingPrice(false);
    }
  }

  async function handleApprove() {
    if (!id) return;
    const priceNum = annualPriceStr.trim() === '' ? null : Number(annualPriceStr);
    if (priceNum !== null && (!Number.isInteger(priceNum) || priceNum < 1000 || priceNum > 1_000_000)) {
      setApproveError(`Custom price must be a whole number from ₹1,000 to ₹10,00,000. Leave it blank to use ${standardLabel}.`);
      return;
    }
    setApproving(true);
    setApproveError(null);
    setPriceError(null);
    setPriceMessage(null);
    setPendingPrice(null);
    let approved = false;
    try {
      const res = await approveHotel(id, { trialDays, features });
      approved = true;
      setHotel(res.hotel);
      setCredentials(res.credentials);
      setShowApprove(false);
      setAnnualPriceStr('');
    } catch (err) {
      setApproveError(err instanceof Error ? err.message : 'Approval failed');
    } finally {
      setApproving(false);
    }
    // Only after a successful approval. A price failure never undoes the approval.
    if (approved && priceNum !== null) await saveCustomPrice(id, priceNum);
  }

  async function handleReject() {
    if (!id || !reason.trim()) return;
    setRejecting(true);
    setRejectError(null);
    try {
      const res = await rejectHotel(id, reason.trim());
      setHotel(res.hotel);
      setShowReject(false);
      setReason('');
    } catch (err) {
      setRejectError(err instanceof Error ? err.message : 'Rejection failed');
    } finally {
      setRejecting(false);
    }
  }

  async function handleResetPassword() {
    if (!id) return;
    setResettingPwd(true);
    setManageError(null);
    try {
      const res = await resetHotelPassword(id);
      setNewCreds({ adminId: res.adminId, password: res.password });
    } catch (err) {
      setManageError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setResettingPwd(false);
      setShowResetPwd(false);
    }
  }

  async function handleSuspend() {
    if (!id) return;
    setSuspending(true);
    setManageError(null);
    try {
      const res = await suspendHotel(id);
      setHotel(res.hotel);
      setShowSuspend(false);
    } catch (err) {
      setManageError(err instanceof Error ? err.message : 'Suspend failed');
      setShowSuspend(false);
    } finally {
      setSuspending(false);
    }
  }

  async function handleActivate() {
    if (!id) return;
    setActivating(true);
    setManageError(null);
    try {
      const res = await activateHotel(id);
      setHotel(res.hotel);
    } catch (err) {
      setManageError(err instanceof Error ? err.message : 'Activation failed');
    } finally {
      setActivating(false);
    }
  }

  async function handleExtendTrial() {
    if (!id) return;
    setExtending(true);
    setManageError(null);
    try {
      const res = await extendTrial(id, extendDays);
      setHotel(res.hotel);
      setShowExtend(false);
    } catch (err) {
      setManageError(err instanceof Error ? err.message : 'Extend trial failed');
      setShowExtend(false);
    } finally {
      setExtending(false);
    }
  }

  function requestSetPlan() {
    if (selectedPlan === 'trial' && hotel && hotel.subscriptionType && hotel.subscriptionType !== 'trial') {
      setConfirmTrial(true);
      return;
    }
    void handleSetPlan();
  }

  async function handleSetPlan() {
    setConfirmTrial(false);
    if (!id || !selectedPlan) return;
    setSettingPlan(true); setPlanError(null);
    try {
      let res;
      if (selectedPlan === 'trial') {
        res = await setTrial(id, planTrialDays);
      } else {
        const opt = PLAN_OPTIONS.find(p => p.id === selectedPlan)!;
        res = await setPlan(id, opt.tier!, opt.days!);
      }
      setHotel(res.hotel);
      setDraftFeatures(res.hotel.features);
      setSelectedPlan(null);
      setPlanSuccess(res.message);
      setTimeout(() => setPlanSuccess(null), 3000);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Plan change failed');
    } finally {
      setSettingPlan(false);
    }
  }

  async function handleSaveFeatures() {
    if (!id || !draftFeatures) return;
    setSavingFeatures(true); setFeaturesError(null);
    try {
      const result = await updateFeatures(id, draftFeatures);
      setHotel(prev => prev ? { ...prev, features: result.features } : null);
      setDraftFeatures(result.features);
      setFeaturesSuccess('Feature flags updated');
      setTimeout(() => setFeaturesSuccess(null), 3000);
    } catch (err) {
      setFeaturesError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingFeatures(false);
    }
  }

  function startEditSettings() {
    if (!hotel) return;
    setSettingsForm({
      hotelName:    hotel.hotelName,
      ownerName:    hotel.ownerName,
      phone:        hotel.phone,
      email:        hotel.email || '',
      address:      hotel.address || '',
      city:         hotel.city || '',
      state:        hotel.state || '',
      pincode:      hotel.pincode || '',
      businessType: hotel.businessType,
    });
    setSettingsError(null);
    setEditingSettings(true);
  }

  async function handleSaveSettings() {
    if (!id) return;
    setSavingSettings(true); setSettingsError(null);
    try {
      const res = await updateHotelSettings(id, settingsForm);
      setHotel(res.hotel);
      setEditingSettings(false);
      setSettingsSuccess('Settings saved');
      setTimeout(() => setSettingsSuccess(null), 3000);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSaveNote() {
    if (!id) return;
    setSavingNote(true); setNoteError(null);
    try {
      const res = await updateHotelNote(id, note);
      setNote(res.saNote);
      setNotedAt(res.saNotedAt);
      setNoteSuccess('Note saved');
      setTimeout(() => setNoteSuccess(null), 2000);
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingNote(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center py-24">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !hotel) {
    return (
      <div className="p-6">
        <div className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-600">
          {error ?? 'Hotel not found'}
        </div>
        <Link to="/super-admin/hotels" className="mt-4 inline-flex items-center gap-1 text-sm text-brand hover:underline">
          <ArrowLeft size={14} /> Back to Hotels
        </Link>
      </div>
    );
  }

  const isPending   = hotel.status === 'pending';
  // P4-SA-05: the end date the server enforces (a trial sets both; a paid plan only subscriptionEndDate)
  const planEnd     = hotel.subscriptionEndDate || hotel.trialEndDate;
  const canSuspend  = hotel.status === 'trial' || hotel.status === 'active';
  const canActivate = hotel.status === 'suspended' || hotel.status === 'expired';
  const canExtend   = hotel.status === 'trial';
  const showManage  = !isPending && hotel.status !== 'rejected' && !credentials;

  const timeline = buildTimeline(hotel);

  return (
    <div className="p-6">
      {/* Back + header */}
      <div className="mb-6">
        <button
          onClick={() => navigate('/super-admin/hotels')}
          className="mb-3 flex items-center gap-1 text-sm text-ink/50 transition hover:text-ink"
        >
          <ArrowLeft size={14} /> Hotels
        </button>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-ink">{hotel.hotelName}</h1>
            <p className="mt-0.5 text-sm text-ink/50">{hotel.ownerName} · {hotel.city}, {hotel.state}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to={`/super-admin/hotels/${hotel._id}/health`}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-ink/60 transition hover:bg-mist hover:text-ink"
            >
              <Activity size={13} />
              Health Score
            </Link>
            <span className={`rounded-full border px-3 py-1 text-xs font-semibold capitalize ${STATUS_BADGE[hotel.status] ?? ''}`}>
              {hotel.status}
            </span>
          </div>
        </div>
      </div>

      {/* Credentials box (shown immediately after approval) */}
      {credentials && <CredentialBox creds={credentials} />}

      {/* Custom price result after approval */}
      {priceMessage && (
        <div className="mb-6 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          {priceMessage}
        </div>
      )}
      {savingPrice && pendingPrice === null && savingAmount !== null && (
        <div className="mb-6 flex items-center gap-2 rounded-lg border border-border bg-mist px-4 py-3 text-sm text-ink/70">
          <Spinner size="sm" />
          Saving the custom price ₹{savingAmount.toLocaleString('en-IN')}/year. Keep this page open until it is saved.
        </div>
      )}
      {pendingPrice !== null && (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="font-semibold">
            Hotel approved, but the custom price ₹{pendingPrice.toLocaleString('en-IN')}/year was not saved.
          </p>
          <p className="mt-1">
            Until it is saved, this hotel will be charged {standardLabel}.
            {priceError ? ` Reason: ${priceError}` : ''}
            {' '}Save it here, or later in Subscriptions.
          </p>
          <button
            onClick={() => { if (id) void saveCustomPrice(id, pendingPrice); }}
            disabled={savingPrice}
            className="mt-3 inline-flex items-center gap-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:opacity-60"
          >
            {savingPrice && <Spinner size="sm" />}
            {savingPrice ? 'Saving price…' : 'Try saving the price again'}
          </button>
        </div>
      )}

      {/* New password after "Reset password" — shown once */}
      {newCreds && (
        <div className="mb-6 rounded-xl border-2 border-green-400 bg-green-50 p-5">
          <p className="mb-3 text-sm font-bold text-green-800">New login for {hotel.hotelName} — give it to the owner on their registered mobile</p>
          <div className="space-y-2 text-sm">
            {[{ label: 'Hotel ID', value: newCreds.adminId }, { label: 'New password', value: newCreds.password }].map(({ label, value }) => (
              <div key={label} className="flex items-center gap-2">
                <span className="w-28 font-medium text-green-700">{label}</span>
                <code className="font-mono text-green-900">{value}</code>
                <CopyButton text={value} />
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-green-700">
            The old password no longer works and the hotel was signed out. This password is not shown again — the owner can change it in Settings → Security.
          </p>
        </div>
      )}

      {showResetPwd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" onClick={() => !resettingPwd && setShowResetPwd(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-canvas p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="mb-2 text-sm font-semibold text-ink">Reset password for {hotel.hotelName}?</h3>
            <p className="mb-5 text-xs leading-relaxed text-ink/55">
              A new password is created and shown once. The old password stops working and everyone signed in as this hotel's admin is signed out.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowResetPwd(false)} disabled={resettingPwd}
                className="rounded-lg border border-border px-4 py-2 text-xs font-medium text-ink/60 hover:bg-mist">Cancel</button>
              <button onClick={() => void handleResetPassword()} disabled={resettingPwd}
                className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand/90 disabled:opacity-50">
                {resettingPwd ? 'Resetting…' : 'Reset password'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Approve / Reject — pending only */}
      {isPending && !credentials && (
        <div className="mb-6 flex gap-3">
          <button
            onClick={() => setShowApprove(true)}
            className="flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-green-700"
          >
            <Check size={15} /> Approve
          </button>
          <button
            onClick={() => setShowReject(true)}
            className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-100"
          >
            <X size={15} /> Reject
          </button>
          {/* The owner chose a login and can already sign in to set up, so a forgotten password
              can be reset before approval too (it becomes their password at approval). */}
          {hotel.requestedAdminId && (
            <button
              onClick={() => { setManageError(null); setNewCreds(null); setShowResetPwd(true); }}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-canvas px-3 py-2 text-sm font-medium text-ink/70 transition hover:bg-mist"
            >
              <KeyRound size={15} /> Reset password
            </button>
          )}
        </div>
      )}
      {isPending && manageError && <p className="-mt-4 mb-4 text-xs text-red-600">{manageError}</p>}

      {/* Manage — non-pending, non-rejected */}
      {showManage && (
        <div className="mb-6 rounded-xl border border-border bg-canvas p-4">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink/40">Management</p>
          <div className="flex flex-wrap gap-2">
            {canSuspend && (
              <button
                onClick={() => { setManageError(null); setShowSuspend(true); }}
                className="flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-600 transition hover:bg-red-100"
              >
                <PauseCircle size={15} /> Suspend
              </button>
            )}
            {canActivate && (
              <button
                onClick={() => { setManageError(null); setShowActivate(true); }}
                className="flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-green-700"
              >
                <PlayCircle size={15} />
                Activate
              </button>
            )}
            {canExtend && (
              <button
                onClick={() => { setManageError(null); setShowExtend(true); }}
                className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-600 transition hover:bg-blue-100"
              >
                <CalendarPlus size={15} /> Extend Trial
              </button>
            )}
            {/* Forgot password → new password for the hotel admin */}
            <button
              onClick={() => { setManageError(null); setNewCreds(null); setShowResetPwd(true); }}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-canvas px-3 py-2 text-sm font-medium text-ink/70 transition hover:bg-mist"
            >
              <KeyRound size={15} /> Reset password
            </button>
          </div>
          {manageError && (
            <p className="mt-2 text-xs text-red-600">{manageError}</p>
          )}
        </div>
      )}

      {/* Hotel info cards */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-canvas p-5">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink/40">Registration</p>
          <dl className="space-y-2 text-sm">
            {[
              { label: 'Business Type', value: hotel.businessType },
              { label: 'Phone',         value: hotel.phone },
              { label: 'Email',         value: hotel.email || '—' },
              { label: 'Registered',    value: fmt(hotel.createdAt) },
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between gap-2">
                <dt className="text-ink/50">{label}</dt>
                <dd className="text-right font-medium text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="rounded-xl border border-border bg-canvas p-5">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink/40">Account</p>
          <dl className="space-y-2 text-sm">
            {[
              { label: 'Admin ID',      value: adminIdText(hotel) },
              { label: 'Plan',          value: hotel.subscriptionType || '—' },
              { label: 'Approved',      value: fmt(hotel.approvedAt) },
              { label: 'Trial End',     value: fmt(hotel.trialEndDate) },
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between gap-2">
                <dt className="text-ink/50">{label}</dt>
                <dd className={`text-right font-medium text-ink ${label === 'Admin ID' ? '' : 'capitalize'}`}>{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        {hotel.rejectionReason && (
          <div className="rounded-xl border border-red-100 bg-red-50 p-5 sm:col-span-2">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-red-400">Rejection Reason</p>
            <p className="text-sm text-red-700">{hotel.rejectionReason}</p>
          </div>
        )}
      </div>

      {/* What the owner has set up — shown before and after approval */}
      <OwnerSetupCard hotelId={hotel._id} pending={hotel.status === 'pending'} ownerChoseLogin={!hotel.adminId && !!hotel.requestedAdminId} />

      {/* Activity Timeline */}
      {timeline.length > 0 && (
        <div className="mt-4 rounded-xl border border-border bg-canvas p-5">
          <p className="mb-4 text-xs font-semibold uppercase tracking-wider text-ink/40">Activity Timeline</p>
          <div className="relative">
            <div className="absolute bottom-0 left-[6px] top-0 w-px bg-border" />
            <ul className="space-y-4">
              {timeline.map((ev, i) => (
                <li key={i} className="relative flex gap-3 pl-5">
                  <span className={`absolute left-0 top-[5px] h-3 w-3 rounded-full border-2 border-canvas ${DOT_COLOR[ev.kind]}`} />
                  <div>
                    <p className="text-sm font-medium text-ink">{ev.label}</p>
                    {ev.date && (
                      <p className="mt-0.5 text-xs text-ink/40">{fmt(ev.date)}</p>
                    )}
                    {ev.detail && (
                      <p className="mt-0.5 text-xs text-red-600">{ev.detail}</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Subscription Management */}
      {!isPending && hotel.status !== 'rejected' && (
        <div className="mt-4 rounded-xl border border-border bg-canvas p-5">
          <div className="mb-4 flex items-center gap-2">
            <CreditCard size={15} className="text-ink/40" />
            <p className="text-xs font-semibold uppercase tracking-wider text-ink/40">Subscription</p>
          </div>

          <div className="mb-4 grid grid-cols-3 gap-3 text-sm">
            <div>
              <p className="text-xs text-ink/50">Current Plan</p>
              <p className="mt-0.5 font-semibold capitalize text-ink">{hotel.subscriptionType || '—'}</p>
            </div>
            <div>
              <p className="text-xs text-ink/50">Expiry Date</p>
              <p className="mt-0.5 font-semibold text-ink">
                {fmt(planEnd)}
              </p>
            </div>
            <div>
              <p className="text-xs text-ink/50">Days Remaining</p>
              <p className="mt-0.5 font-semibold text-ink">
                {(() => {
                  const d = remainingDays(planEnd);
                  return d === null ? '—' : `${d}d`;
                })()}
              </p>
            </div>
          </div>

          {confirmTrial && (
            <SAConfirm
              title="End the paid plan?"
              body={<>
                <strong className="text-ink">{hotel.hotelName}</strong> is on the paid <span className="capitalize">{hotel.subscriptionType}</span> plan until {fmt(planEnd)}.
                Moving it to a {planTrialDays}-day trial replaces that plan, and the paid days left are lost.
              </>}
              confirmLabel="Yes, move to Trial"
              busy={settingPlan}
              onConfirm={() => void handleSetPlan()}
              onCancel={() => setConfirmTrial(false)}
            />
          )}

          <p className="mb-2 text-sm font-medium text-ink/70">Change Plan</p>
          <div className="flex flex-wrap gap-2">
            {PLAN_OPTIONS.map(opt => (
              <button
                key={opt.id}
                onClick={() => setSelectedPlan(selectedPlan === opt.id ? null : opt.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  selectedPlan === opt.id
                    ? 'border-brand bg-brand/10 text-brand'
                    : 'border-border bg-canvas text-ink/60 hover:bg-mist'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {selectedPlan === 'trial' && (
            <div className="mt-3">
              <label className="mb-1.5 block text-sm font-medium text-ink/70">
                Trial days: <strong>{planTrialDays}</strong>
              </label>
              <input
                type="range" min={1} max={90} value={planTrialDays}
                onChange={e => setPlanTrialDays(Number(e.target.value))}
                className="w-full accent-brand"
              />
              <div className="mt-1 flex justify-between text-xs text-ink/40">
                <span>1 day</span><span>90 days</span>
              </div>
            </div>
          )}

          {selectedPlan && (
            <button
              onClick={requestSetPlan}
              disabled={settingPlan}
              className="mt-3 flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand/90 disabled:opacity-60"
            >
              {settingPlan && <Spinner size="sm" />}
              {settingPlan ? 'Applying…' : `Apply ${PLAN_OPTIONS.find(p => p.id === selectedPlan)?.label} Plan`}
            </button>
          )}

          {planError   && <p className="mt-2 text-xs text-red-600">{planError}</p>}
          {planSuccess && <p className="mt-2 text-xs text-green-600">{planSuccess}</p>}
        </div>
      )}

      {/* Feature Flags */}
      {draftFeatures && !isPending && hotel.status !== 'rejected' && (
        <div className="mt-4 rounded-xl border border-border bg-canvas p-5">
          <div className="mb-4 flex items-center gap-2">
            <Sliders size={15} className="text-ink/40" />
            <p className="text-xs font-semibold uppercase tracking-wider text-ink/40">Feature Flags</p>
          </div>

          <div className="space-y-5">
            {FEATURE_GROUPS.map(({ section, flags }) => (
              <div key={section}>
                <p className="mb-2.5 text-xs font-semibold text-ink/40 uppercase tracking-wider">{section}</p>
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                  {flags.map(([key, label]) => (
                    <div
                      key={key}
                      className="flex cursor-pointer items-center gap-2.5"
                      onClick={() => setDraftFeatures(f => f ? { ...f, [key]: !f[key] } : f)}
                    >
                      <div className={`relative h-5 w-9 flex-shrink-0 rounded-full transition-colors ${
                        draftFeatures[key] ? 'bg-brand' : 'bg-ink/20'
                      }`}>
                        <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                          draftFeatures[key] ? 'translate-x-4' : 'translate-x-0'
                        }`} />
                      </div>
                      <span className="text-sm text-ink">{label}</span>
                    </div>
                  ))}
                </div>
                {/* Customer Identification mode — shown inside Customer & Loyalty section */}
                {section === 'Customer & Loyalty' && (
                  <div className="mt-3 flex items-center gap-3">
                    <label className="text-sm text-ink/70 whitespace-nowrap">Guest ID mode:</label>
                    <select
                      value={draftFeatures.customerIdentification}
                      onChange={e => setDraftFeatures(f => f ? { ...f, customerIdentification: e.target.value as Hotel['features']['customerIdentification'] } : f)}
                      className="rounded-md border border-border bg-canvas px-2.5 py-1.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand/30"
                    >
                      <option value="disabled">Disabled</option>
                      <option value="name_only">Name only</option>
                      <option value="name_mobile">Name + Mobile</option>
                    </select>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="mt-5 flex items-center gap-3">
            <button
              onClick={handleSaveFeatures}
              disabled={savingFeatures}
              className="flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand/90 disabled:opacity-60"
            >
              {savingFeatures && <Spinner size="sm" />}
              {savingFeatures ? 'Saving…' : 'Save Flags'}
            </button>
            {featuresError   && <p className="text-xs text-red-600">{featuresError}</p>}
            {featuresSuccess && <p className="text-xs text-green-600">{featuresSuccess}</p>}
          </div>
        </div>
      )}

      {/* Hotel Settings */}
      <div className="mt-4 rounded-xl border border-border bg-canvas p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings size={15} className="text-ink/40" />
            <p className="text-xs font-semibold uppercase tracking-wider text-ink/40">Hotel Settings</p>
          </div>
          {!editingSettings ? (
            <button
              onClick={startEditSettings}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1 text-xs font-medium text-ink/60 transition hover:bg-mist"
            >
              <Pencil size={12} /> Edit
            </button>
          ) : (
            <button
              onClick={() => { setEditingSettings(false); setSettingsError(null); }}
              className="text-xs text-ink/40 hover:text-ink transition"
            >
              Cancel
            </button>
          )}
        </div>

        {settingsSuccess && (
          <p className="mb-3 text-xs text-green-600">{settingsSuccess}</p>
        )}

        {!editingSettings ? (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {[
              { label: 'Hotel Name',    value: hotel.hotelName },
              { label: 'Owner Name',    value: hotel.ownerName },
              { label: 'Phone',         value: hotel.phone },
              { label: 'Email',         value: hotel.email || '—' },
              { label: 'Business Type', value: hotel.businessType },
              { label: 'Address',       value: hotel.address || '—' },
              { label: 'City',          value: hotel.city || '—' },
              { label: 'State',         value: hotel.state || '—' },
              { label: 'Pincode',       value: hotel.pincode || '—' },
              { label: 'Admin ID',      value: adminIdText(hotel) },
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between gap-2">
                <dt className="text-ink/50">{label}</dt>
                <dd className={`text-right font-medium text-ink ${label === 'Admin ID' ? '' : 'capitalize'}`}>{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {([
                { key: 'hotelName',    label: 'Hotel Name',    type: 'text'  },
                { key: 'ownerName',    label: 'Owner Name',    type: 'text'  },
                { key: 'phone',        label: 'Phone',         type: 'tel'   },
                { key: 'email',        label: 'Email',         type: 'email' },
                { key: 'address',      label: 'Address',       type: 'text'  },
                { key: 'city',         label: 'City',          type: 'text'  },
                { key: 'state',        label: 'State',         type: 'text'  },
                { key: 'pincode',      label: 'Pincode',       type: 'text'  },
              ] as { key: keyof HotelSettingsPayload; label: string; type: string }[]).map(({ key, label, type }) => (
                <div key={key} className="space-y-1">
                  <label className="block text-xs font-medium text-ink/50">{label}</label>
                  <input
                    type={type}
                    value={(settingsForm[key] as string) ?? ''}
                    onChange={e => setSettingsForm(f => ({ ...f, [key]: e.target.value }))}
                    disabled={savingSettings}
                    className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-ink placeholder-ink/30 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand disabled:opacity-50"
                  />
                </div>
              ))}
              <div className="space-y-1">
                <label className="block text-xs font-medium text-ink/50">Business Type</label>
                <select
                  value={settingsForm.businessType ?? ''}
                  onChange={e => setSettingsForm(f => ({ ...f, businessType: e.target.value }))}
                  disabled={savingSettings}
                  className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand disabled:opacity-50"
                >
                  {['restaurant','hotel','bakery','cafe','sweet-shop','juice-shop','fast-food','cloud-kitchen','food-court','mess','catering','veg','non-veg','both'].map(bt => (
                    <option key={bt} value={bt}>{bt}</option>
                  ))}
                </select>
              </div>
            </div>
            {settingsError && <p className="text-xs text-red-600">{settingsError}</p>}
            <button
              onClick={handleSaveSettings}
              disabled={savingSettings}
              className="flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand/90 disabled:opacity-60"
            >
              {savingSettings && <Spinner size="sm" />}
              {savingSettings ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        )}
      </div>

      {/* Internal Notes */}
      <div className="mt-4 rounded-xl border border-border bg-canvas p-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText size={15} className="text-ink/40" />
            <p className="text-xs font-semibold uppercase tracking-wider text-ink/40">Internal Notes</p>
          </div>
          {notedAt && (
            <span className="text-[10px] text-ink/30">
              Saved {new Date(notedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
            </span>
          )}
        </div>
        <textarea
          value={note}
          onChange={e => setNote(e.target.value)}
          rows={4}
          placeholder="Add internal remarks about this hotel (only visible to super admins)…"
          disabled={savingNote}
          className="w-full resize-none rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder-ink/40 outline-none transition focus:border-brand/50 focus:ring-2 focus:ring-brand/20 disabled:opacity-50"
        />
        <div className="mt-2 flex items-center gap-3">
          <button
            onClick={handleSaveNote}
            disabled={savingNote}
            className="flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand/90 disabled:opacity-60"
          >
            {savingNote && <Spinner size="sm" />}
            {savingNote ? 'Saving…' : 'Save Note'}
          </button>
          {noteSuccess && <p className="text-xs text-green-600">{noteSuccess}</p>}
          {noteError   && <p className="text-xs text-red-600">{noteError}</p>}
        </div>
      </div>

      {/* ── Approve Modal ── */}
      {showApprove && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-canvas p-6 shadow-xl">
            <h2 className="mb-4 text-base font-bold text-ink">Approve Hotel</h2>

            <div className="mb-4">
              <label className="mb-1.5 block text-sm font-medium text-ink/70">
                Trial Period (days): <strong>{trialDays}</strong>
              </label>
              <input
                type="range" min={1} max={90} value={trialDays}
                onChange={e => setTrialDays(Number(e.target.value))}
                className="w-full accent-brand"
              />
              <div className="mt-1 flex justify-between text-xs text-ink/40">
                <span>1 day</span><span>90 days</span>
              </div>
            </div>

            <div className="mb-4">
              <label className="mb-1.5 block text-sm font-medium text-ink/70">
                Custom Annual Price (₹/year)
              </label>
              <input
                type="number"
                value={annualPriceStr}
                onChange={e => setAnnualPriceStr(e.target.value)}
                placeholder="e.g. 8000"
                min={1000}
                max={1000000}
                step={1}
                className="w-full rounded-lg border border-border bg-canvas px-3.5 py-2 text-sm text-ink placeholder-ink/40 outline-none transition focus:border-brand/50 focus:ring-2 focus:ring-brand/20"
              />
              <p className="mt-1 text-xs text-ink/40">
                Optional. The hotel pays this every year, from its first subscription and at each renewal. Leave blank to use {standardLabel}. You can change it later in Subscriptions.
              </p>
            </div>

            <div className="mb-5">
              <p className="mb-2 text-sm font-medium text-ink/70">Feature Flags</p>
              <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                {APPROVE_FEATURE_LABELS.map(([key, label]) => (
                  <div
                    key={key}
                    className="flex cursor-pointer items-center gap-2.5"
                    onClick={() => setFeatures(f => ({ ...f, [key]: !(f as any)[key] }))}
                  >
                    <div className={`relative h-5 w-9 flex-shrink-0 rounded-full transition-colors ${
                      (features as any)[key] ? 'bg-brand' : 'bg-ink/20'
                    }`}>
                      <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                        (features as any)[key] ? 'translate-x-4' : 'translate-x-0'
                      }`} />
                    </div>
                    <span className="text-sm text-ink">{label}</span>
                  </div>
                ))}
              </div>
            </div>

            {approveError && (
              <div className="mb-3 rounded-lg border border-red-100 bg-red-50 px-4 py-2 text-sm text-red-600">
                {approveError}
              </div>
            )}

            {approving && annualPriceStr.trim() !== '' && (
              <p className="mb-3 text-xs text-ink/60">
                Keep this page open. The custom price is saved right after the approval.
              </p>
            )}

            <div className="flex gap-3">
              <button
                onClick={handleApprove}
                disabled={approving}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-green-600 py-2.5 text-sm font-semibold text-white transition hover:bg-green-700 disabled:opacity-60"
              >
                {approving && <Spinner size="sm" />}
                {approving ? 'Approving…' : 'Approve & Start Trial'}
              </button>
              <button
                onClick={() => { setShowApprove(false); setAnnualPriceStr(''); setApproveError(null); }}
                className="rounded-lg border border-border px-4 py-2.5 text-sm text-ink/60 transition hover:bg-mist"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Reject Modal ── */}
      {showReject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-canvas p-6 shadow-xl">
            <h2 className="mb-4 text-base font-bold text-ink">Reject Application</h2>
            <div className="mb-4">
              <label className="mb-1.5 block text-sm font-medium text-ink/70">Reason *</label>
              <textarea
                value={reason}
                onChange={e => setReason(e.target.value)}
                rows={3}
                placeholder="Explain why this registration is being rejected…"
                className="w-full resize-none rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder-ink/40 outline-none transition focus:border-brand/50 focus:ring-2 focus:ring-brand/20"
              />
            </div>
            {rejectError && (
              <div className="mb-3 rounded-lg border border-red-100 bg-red-50 px-4 py-2 text-sm text-red-600">
                {rejectError}
              </div>
            )}
            <div className="flex gap-3">
              <button
                onClick={handleReject}
                disabled={rejecting || !reason.trim()}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-600 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
              >
                {rejecting && <Spinner size="sm" />}
                {rejecting ? 'Rejecting…' : 'Reject Application'}
              </button>
              <button
                onClick={() => { setShowReject(false); setReason(''); }}
                className="rounded-lg border border-border px-4 py-2.5 text-sm text-ink/60 transition hover:bg-mist"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Suspend Modal ── */}
      {showSuspend && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-canvas p-6 shadow-xl">
            <h2 className="mb-2 text-base font-bold text-ink">Suspend Hotel?</h2>
            <p className="mb-5 text-sm text-ink/60">
              This will immediately revoke all active sessions and lock out{' '}
              <strong className="text-ink">{hotel.hotelName}</strong>.
            </p>
            <div className="flex gap-3">
              <button
                onClick={handleSuspend}
                disabled={suspending}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-red-600 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-60"
              >
                {suspending && <Spinner size="sm" />}
                {suspending ? 'Suspending…' : 'Yes, Suspend'}
              </button>
              <button
                onClick={() => setShowSuspend(false)}
                className="rounded-lg border border-border px-4 py-2.5 text-sm text-ink/60 transition hover:bg-mist"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Activate Modal ── */}
      {showActivate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-canvas p-6 shadow-xl">
            <h2 className="mb-2 text-base font-bold text-ink">Activate Hotel?</h2>
            <p className="mb-5 text-sm text-ink/60">
              Are you sure you want to activate{' '}
              <strong className="text-ink">{hotel.hotelName}</strong>? This will restore their access.
            </p>
            <div className="flex gap-3">
              <button
                onClick={async () => { await handleActivate(); setShowActivate(false); }}
                disabled={activating}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-green-600 py-2.5 text-sm font-semibold text-white transition hover:bg-green-700 disabled:opacity-60"
              >
                {activating && <Spinner size="sm" />}
                {activating ? 'Activating…' : 'Yes, Activate'}
              </button>
              <button
                onClick={() => setShowActivate(false)}
                className="rounded-lg border border-border px-4 py-2.5 text-sm text-ink/60 transition hover:bg-mist"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Extend Trial Modal ── */}
      {showExtend && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-canvas p-6 shadow-xl">
            <h2 className="mb-4 text-base font-bold text-ink">Extend Trial</h2>
            <label className="mb-1.5 block text-sm font-medium text-ink/70">
              Add days: <strong>{extendDays}</strong>
            </label>
            <input
              type="range" min={1} max={90} value={extendDays}
              onChange={e => setExtendDays(Number(e.target.value))}
              className="w-full accent-brand"
            />
            <div className="mb-5 mt-1 flex justify-between text-xs text-ink/40">
              <span>1 day</span><span>90 days</span>
            </div>
            <div className="flex gap-3">
              <button
                onClick={handleExtendTrial}
                disabled={extending}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-brand py-2.5 text-sm font-semibold text-white transition hover:bg-brand/90 disabled:opacity-60"
              >
                {extending && <Spinner size="sm" />}
                {extending ? 'Extending…' : `Add ${extendDays} day${extendDays !== 1 ? 's' : ''}`}
              </button>
              <button
                onClick={() => setShowExtend(false)}
                className="rounded-lg border border-border px-4 py-2.5 text-sm text-ink/60 transition hover:bg-mist"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
