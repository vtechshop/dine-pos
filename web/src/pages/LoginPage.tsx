import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { CheckCircle, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Spinner } from '../components/ui/Spinner';
import { ApiError } from '../api/client';
import { SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY, SUPPORT_PAGE } from '../config/support';
import { requestPasswordReset } from '../api/auth';

type LoginMode = 'admin' | 'cashier' | 'kitchen';

const APP_VERSION = 'v1.0-rc1';

/** "Forgot password?" → sends a reset request to DinePOS Super Admin (no WhatsApp). */
function ForgotPassword({ defaultId }: { defaultId: string }) {
  const [open, setOpen]     = useState(false);
  const [value, setValue]   = useState('');
  const [busy, setBusy]     = useState(false);
  const [done, setDone]     = useState<string | null>(null);
  const [err, setErr]       = useState<string | null>(null);

  function start() {
    setValue(defaultId.trim());
    setDone(null); setErr(null); setOpen(true);
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) { setErr('Enter your Admin ID, email or registered mobile number.'); return; }
    setBusy(true); setErr(null);
    try {
      setDone((await requestPasswordReset(value.trim())).message);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not send the request. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="mt-3 text-center">
        <button type="button" onClick={start} className="text-sm font-medium text-brand hover:underline">
          Forgot password?
        </button>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-xl border border-border bg-mist px-4 py-4">
      {done ? (
        <div className="text-center">
          <CheckCircle size={22} className="mx-auto mb-2 text-emerald-600" />
          <p className="text-sm font-semibold text-ink">Request sent</p>
          <p className="mt-1 text-xs leading-relaxed text-ink/60">{done}</p>
          <button type="button" onClick={() => setOpen(false)} className="mt-3 text-xs font-medium text-brand hover:underline">Back to sign in</button>
        </div>
      ) : (
        <form onSubmit={send} className="space-y-3">
          <div>
            <p className="text-sm font-semibold text-ink">Forgot password?</p>
            <p className="mt-0.5 text-xs text-ink/55">We'll send a reset request to DinePOS support. They will give you a new password on your registered mobile.</p>
          </div>
          <input
            autoFocus
            value={value}
            onChange={e => setValue(e.target.value)}
            aria-label="Admin ID, email or registered mobile number"
            placeholder="Admin ID, email or registered mobile"
            className="block w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-ink outline-none focus:border-brand/50 focus:ring-2 focus:ring-brand/20"
          />
          {err && <p className="text-xs text-red-600">{err}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)}
              className="flex-1 rounded-lg border border-border bg-canvas py-2 text-xs font-medium text-ink/60 hover:bg-ink/5">Cancel</button>
            <button type="submit" disabled={busy}
              className="flex-1 rounded-lg bg-brand py-2 text-xs font-semibold text-white hover:bg-brand/90 disabled:opacity-60">
              {busy ? 'Sending…' : 'Send reset request'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function roleDestination(role: string | null): string {
  // Super admins sign in through this same form (see handleSubmit).
  if (role === 'superadmin') return '/super-admin/dashboard';
  if (role === 'kitchen')    return '/kitchen';
  return '/dashboard';
}

export function LoginPage() {
  const { isAuthenticated, login, loginCashier, loginKitchen, loginSuperAdmin, role } = useAuth();
  const [mode, setMode]           = useState<LoginMode>('admin');

  // Admin fields
  const [userId, setUserId]       = useState('');
  const [password, setPassword]   = useState('');
  const [showPwd, setShowPwd]     = useState(false);

  // Device-linked hotel — read on mount and refreshed when switching to cashier tab.
  // These two keys are written by AuthContext.login() and survive logout.
  const [deviceHotelId,   setDeviceHotelId]   = useState(() => localStorage.getItem('pos_device_hotel_id')   ?? '');
  const [deviceHotelName, setDeviceHotelName] = useState(() => localStorage.getItem('pos_device_hotel_name') ?? '');

  // Cashier credential fields
  const [employeeCode, setEmployeeCode] = useState('');
  const [pin, setPin]                   = useState('');
  const [showPin, setShowPin]           = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState<string | null>(null);

  if (isAuthenticated) return <Navigate to={roleDestination(role)} replace />;

  function switchMode(next: LoginMode) {
    setMode(next);
    setError(null);
    setPin('');
    if (next !== 'admin') {
      // Re-read so the panel reflects a hotel linked after this page first mounted
      setDeviceHotelId(localStorage.getItem('pos_device_hotel_id')   ?? '');
      setDeviceHotelName(localStorage.getItem('pos_device_hotel_name') ?? '');
    }
  }

  function handleChangeHotel() {
    localStorage.removeItem('pos_device_hotel_id');
    localStorage.removeItem('pos_device_hotel_name');
    setDeviceHotelId('');
    setDeviceHotelName('');
    switchMode('admin');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'admin') {
        try {
          await login(userId.trim(), password);
        } catch (hotelErr) {
          // One login form for everyone: if these aren't hotel credentials, try
          // them as super admin before reporting the hotel error. Only for
          // "wrong credentials" — blocked/expired hotels keep their own message.
          if (!(hotelErr instanceof ApiError && (hotelErr.status === 401 || hotelErr.status === 404))) throw hotelErr;
          try {
            await loginSuperAdmin(userId.trim(), password);
          } catch {
            throw hotelErr;
          }
        }
      } else if (mode === 'kitchen') {
        await loginKitchen(deviceHotelId, pin.trim());
      } else {
        await loginCashier(deviceHotelId, employeeCode.trim().toUpperCase(), pin);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex h-full flex-col items-center overflow-y-auto bg-mist px-4 py-10">
      <div className="my-auto w-full max-w-sm">
        {/* Brand */}
        <div className="mb-8 text-center">
          <img
            src="/branding/logo-64.png"
            alt="Dine POS"
            className="mx-auto mb-3 h-14 w-14 rounded-2xl object-contain shadow-md"
          />
          <h1 className="text-2xl font-bold text-ink">Dine POS</h1>
          <p className="mt-1 text-sm text-ink/50">Sign in to your Dine POS account</p>
        </div>

        {/* Card */}
        <div className="rounded-2xl border border-border bg-canvas p-8 shadow-sm">
          {/* Mode tabs */}
          <div className="mb-6 flex overflow-hidden rounded-lg border border-border">
            {(['admin', 'cashier', 'kitchen'] as const).map(m => (
              <button
                key={m}
                type="button"
                onClick={() => switchMode(m)}
                className={`flex-1 py-2 text-sm font-medium transition ${
                  mode === m
                    ? 'bg-brand text-canvas'
                    : 'text-ink/60 hover:bg-mist'
                }`}
              >
                {m === 'admin' ? 'Hotel Admin' : m === 'cashier' ? 'Cashier' : 'Kitchen'}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            {mode === 'admin' ? (
              <>
                {/* User ID */}
                <div>
                  <label htmlFor="userId" className="block text-sm font-medium text-ink/70">
                    Admin ID or Email
                  </label>
                  <input
                    id="userId"
                    type="text"
                    autoComplete="username"
                    required
                    value={userId}
                    onChange={e => setUserId(e.target.value)}
                    className="mt-1.5 block w-full rounded-lg border border-border px-3.5 py-2.5 text-sm text-ink placeholder-ink/40 outline-none transition focus:border-brand/50 focus:ring-2 focus:ring-brand/20"
                    placeholder="Enter your ID or email"
                  />
                </div>

                {/* Password */}
                <div>
                  <label htmlFor="password" className="block text-sm font-medium text-ink/70">
                    Password
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="password"
                      type={showPwd ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      className="block w-full rounded-lg border border-border px-3.5 py-2.5 pr-10 text-sm text-ink placeholder-ink/40 outline-none transition focus:border-brand/50 focus:ring-2 focus:ring-brand/20"
                      placeholder="Enter your password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd(v => !v)}
                      aria-label={showPwd ? 'Hide password' : 'Show password'}
                      aria-pressed={showPwd}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-ink/40 hover:text-ink/60"
                      tabIndex={-1}
                    >
                      {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </>
            ) : deviceHotelId ? (
              <>
                {/* Linked hotel panel */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3.5">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-emerald-600">
                    Connected Hotel
                  </p>
                  <p className="mt-1 text-sm font-semibold text-ink">
                    {deviceHotelName || 'This Hotel'}
                  </p>
                  <div className="mt-2.5 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[12px] font-medium text-emerald-600">
                      <CheckCircle size={13} strokeWidth={2.5} />
                      This device is linked
                    </span>
                    <button
                      type="button"
                      onClick={handleChangeHotel}
                      className="text-[12px] font-medium text-brand hover:underline"
                    >
                      Change Hotel
                    </button>
                  </div>
                </div>

                {/* Employee Code (cashier only — the kitchen uses one shared PIN) */}
                {mode === 'cashier' && <div>
                  <label htmlFor="employeeCode" className="block text-sm font-medium text-ink/70">
                    Employee Code
                  </label>
                  <input
                    id="employeeCode"
                    type="text"
                    autoComplete="username"
                    required
                    value={employeeCode}
                    onChange={e => setEmployeeCode(e.target.value.toUpperCase())}
                    className="mt-1.5 block w-full rounded-lg border border-border px-3.5 py-2.5 text-sm text-ink placeholder-ink/40 outline-none transition focus:border-brand/50 focus:ring-2 focus:ring-brand/20"
                    placeholder="e.g. CSH01"
                  />
                </div>}

                {/* PIN */}
                <div>
                  <label htmlFor="pin" className="block text-sm font-medium text-ink/70">
                    {mode === 'kitchen' ? 'Kitchen PIN' : 'PIN'}
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="pin"
                      type={showPin ? 'text' : 'password'}
                      autoComplete="current-password"
                      inputMode="numeric"
                      required
                      value={pin}
                      onChange={e => setPin(e.target.value)}
                      className="block w-full rounded-lg border border-border px-3.5 py-2.5 pr-10 text-sm text-ink placeholder-ink/40 outline-none transition focus:border-brand/50 focus:ring-2 focus:ring-brand/20"
                      placeholder={mode === 'kitchen' ? 'Enter the kitchen PIN' : 'Enter your PIN'}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin(v => !v)}
                      aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                      aria-pressed={showPin}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-ink/40 hover:text-ink/60"
                      tabIndex={-1}
                    >
                      {showPin ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              /* Not linked panel — no submit button rendered below */
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-6 text-center">
                <p className="text-sm font-semibold text-amber-800">
                  This POS terminal is not linked to a hotel.
                </p>
                <p className="mt-1.5 text-[12px] leading-relaxed text-amber-600">
                  A Hotel Admin must sign in first to link this device.
                </p>
                <button
                  type="button"
                  onClick={() => switchMode('admin')}
                  className="mt-4 rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-white transition hover:bg-brand/90"
                >
                  Login as Hotel Admin
                </button>
              </div>
            )}

            {/* Error */}
            {error && (
              <div data-testid="login-error" className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-600">
                {error}
              </div>
            )}

            {/* Submit — hidden when cashier tab is open but device is not linked */}
            {(mode === 'admin' || !!deviceHotelId) && (
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading && <Spinner size="sm" />}
                {loading ? 'Signing in…' : 'Sign in'}
              </button>
            )}
          </form>

          {/* Forgot password — right under Sign in (admin only; cashier PINs are reset by the admin) */}
          {mode === 'admin' && <ForgotPassword defaultId={userId} />}

          {/* Role hint */}
          {(mode === 'admin' || !!deviceHotelId) && (
            <p className="mt-5 text-center text-[11px] text-ink/40">
              {mode === 'admin'
                ? 'Hotel Admin · Manager'
                : mode === 'kitchen'
                ? 'Kitchen PIN is set by your admin in Settings → Printers'
                : 'Sign in with your employee code and PIN'}
            </p>
          )}
        </div>

        {/* Register link */}
        <p className="mt-4 text-center text-sm text-ink/50">
          New to Dine POS?{' '}
          <Link to="/register" className="font-medium text-brand hover:underline">
            Start Free Trial
          </Link>
        </p>

        {/* Footer */}
        <div className="mt-4 flex flex-col items-center gap-2.5 text-xs text-ink/40">
          <span>
            Need help?{' '}
            {/* Support page offers WhatsApp, call and email */}
            <Link to={SUPPORT_PAGE} className="font-medium text-brand hover:underline">
              Contact Support
            </Link>
            <span className="text-ink/30"> · </span>
            <a href={`tel:${SUPPORT_PHONE}`} className="text-ink/50 hover:underline">{SUPPORT_PHONE_DISPLAY}</a>
          </span>
          <span className="text-ink/30">Dine POS · {APP_VERSION}</span>
        </div>
      </div>
    </div>
  );
}
