// Regression (Dec 2026, owner: "automatic ah logout aachu" — the desktop app logged itself out).
// The access token lasts 15 min and is renewed with the refresh token. The API restarted while the
// app was opening, the renewal got a 5xx / no reply, and the site treated that as "login invalid"
// and signed the user out. Now only a definite refusal (400/401/403) signs out; a server that
// cannot answer keeps the login. Also: a token renewed by another tab is reused instead of
// refreshing again with the old refresh token (which the server treats as theft → all tabs out).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

type FetchCall = { url: string; body?: string; auth?: string };

function memoryStorage(seed: Record<string, string>) {
  const m = new Map(Object.entries(seed));
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let calls: FetchCall[];
let replace: ReturnType<typeof vi.fn>;

async function setup(refreshReply: () => Response | Promise<Response>, opts: { swapTokenOnFirstCall?: string } = {}) {
  vi.resetModules();
  calls = [];
  replace = vi.fn();
  const storage = memoryStorage({ pos_token: 'old-access', pos_refresh_token: 'rt-1', pos_role: 'admin' });
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { location: { pathname: '/cashier', replace } });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
    calls.push({ url, body: init.body as string | undefined, auth });
    if (url.endsWith('/auth/refresh')) return refreshReply();
    if (auth === 'Bearer new-access') return json(200, { ok: true });
    if (opts.swapTokenOnFirstCall && calls.length === 1) {
      // Another tab renews the login while this request is on its way
      storage.setItem('pos_token', opts.swapTokenOnFirstCall);
      storage.setItem('pos_refresh_token', 'rt-from-other-tab');
    }
    return json(401, { message: 'Token expired' });
  }));
  const client = await import('../client');
  const expired = vi.fn();
  const updated = vi.fn();
  client.configureAuth({ onAuthExpired: expired, onTokenUpdated: updated });
  return { client, storage, expired, updated };
}

beforeEach(() => { vi.useRealTimers(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('silent token refresh', () => {
  it('server restarting (502) on refresh: stays signed in, tokens kept, clear message', async () => {
    const { client, storage, expired } = await setup(() => json(502, { message: 'Bad gateway' }));
    const err = (await client.apiFetch('/orders').catch((e: unknown) => e)) as InstanceType<typeof client.ApiError>;
    expect(err).toBeInstanceOf(client.ApiError);
    expect(err.status).toBe(503);
    expect(err.message).toMatch(/still signed in/);
    expect(expired).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(storage.getItem('pos_token')).toBe('old-access');
    expect(storage.getItem('pos_refresh_token')).toBe('rt-1');
  });

  it('no internet / no reply on refresh: stays signed in', async () => {
    const { client, expired } = await setup(() => { throw new TypeError('Failed to fetch'); });
    const err = (await client.apiFetch('/orders').catch((e: unknown) => e)) as InstanceType<typeof client.ApiError>;
    expect(err.status).toBe(503);
    expect(expired).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('rate limited (429) on refresh: stays signed in', async () => {
    const { client, expired } = await setup(() => json(429, { message: 'Too many requests' }));
    await client.apiFetch('/orders').catch(() => {});
    expect(expired).not.toHaveBeenCalled();
  });

  it('server refuses the refresh token (401): signs out and goes to /login, as before', async () => {
    const { client, expired } = await setup(() => json(401, { message: 'Invalid or revoked refresh token' }));
    const err = (await client.apiFetch('/orders').catch((e: unknown) => e)) as InstanceType<typeof client.ApiError>;
    expect(err.status).toBe(401);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/login');
  });

  it('account not active (403) on refresh: signs out', async () => {
    const { client, expired } = await setup(() => json(403, { message: 'Account not active' }));
    await client.apiFetch('/orders').catch(() => {});
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it('refresh works: saves the new tokens and retries the request once', async () => {
    const { client, storage, updated, expired } = await setup(() => json(200, { token: 'new-access', refreshToken: 'rt-2' }));
    await expect(client.apiFetch('/orders')).resolves.toEqual({ ok: true });
    expect(storage.getItem('pos_token')).toBe('new-access');
    expect(storage.getItem('pos_refresh_token')).toBe('rt-2');
    expect(updated).toHaveBeenCalledWith('new-access', 'rt-2');
    expect(expired).not.toHaveBeenCalled();
    expect(calls.filter(c => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('another tab already renewed the login: reuses it, does not refresh with the old token', async () => {
    const { client, updated } = await setup(() => json(401, { message: 'reuse detected' }), { swapTokenOnFirstCall: 'new-access' });
    await expect(client.apiFetch('/orders')).resolves.toEqual({ ok: true });
    expect(calls.filter(c => c.url.endsWith('/auth/refresh'))).toHaveLength(0);
    expect(updated).toHaveBeenCalledWith('new-access', 'rt-from-other-tab');
  });

  it('several requests failing at once share a single refresh call', async () => {
    const { client } = await setup(() => json(200, { token: 'new-access', refreshToken: 'rt-2' }));
    await Promise.all([client.apiFetch('/a'), client.apiFetch('/b'), client.apiFetch('/c')]);
    expect(calls.filter(c => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
  });
});

describe('refreshFailureOutcome', () => {
  it('only 400/401/403 end the session', async () => {
    const { refreshFailureOutcome } = await import('../client');
    expect([400, 401, 403].map(refreshFailureOutcome)).toEqual(['rejected', 'rejected', 'rejected']);
    expect([null, 404, 408, 429, 500, 502, 503, 504, 520, 524].map(refreshFailureOutcome).every(o => o === 'unavailable')).toBe(true);
  });
});
