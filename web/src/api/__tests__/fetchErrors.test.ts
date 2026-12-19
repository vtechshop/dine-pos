// Regression (Dec 2026): while the API restarted, the Orders page showed the browser's raw text
// "signal is aborted without reason" (the 20 s request timer fired). Staff now see a plain
// message, and the error kinds stay the same so the offline bill queue still retries them.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { classifySyncError } from '../../sync/syncEngine';

function memoryStorage() {
  const m = new Map<string, string>([['pos_token', 't'], ['pos_role', 'admin']]);
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}

/** fetch that never answers; it rejects the way browsers do when its signal is aborted. */
const hangingFetch = vi.fn((_url: string, init: RequestInit = {}) => new Promise<Response>((_res, rej) => {
  init.signal?.addEventListener('abort', () => rej(new DOMException('signal is aborted without reason', 'AbortError')));
}));

async function load(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  vi.resetModules();
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('window', { location: { pathname: '/admin/orders', replace: vi.fn() } });
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
  return import('../client');
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('apiFetch error messages', () => {
  it('server too slow (20 s timer): plain message, still a timeout for the bill queue', async () => {
    vi.useFakeTimers();
    const { apiFetch } = await load(hangingFetch);
    const p = apiFetch('/orders').catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(20_000);
    const err = await p as Error;
    expect(err.message).toBe('The server took too long to answer. Please try again.');
    expect(err.message).not.toMatch(/signal|aborted/i);
    expect(err.name).toBe('TimeoutError');
    expect(classifySyncError(err)).toMatchObject({ kind: 'retryable', code: 'timeout' });
  });

  it('no connection: plain message, still a network error for the bill queue', async () => {
    const { apiFetch } = await load(async () => { throw new TypeError('Failed to fetch'); });
    const err = await apiFetch('/orders').catch((e: Error) => e) as Error;
    expect(err).toBeInstanceOf(TypeError);
    expect(err.message).toBe('Could not reach the server. Check the internet connection and try again.');
    expect(classifySyncError(err)).toMatchObject({ kind: 'retryable', code: 'network' });
  });

  it("a caller's own cancel is passed through unchanged", async () => {
    const { apiFetch } = await load(hangingFetch);
    const own = new AbortController();
    const p = apiFetch('/orders', { signal: own.signal }).catch((e: Error) => e);
    own.abort();
    const err = await p as Error;
    expect(err.name).toBe('AbortError');
  });

  it('a normal answer is unchanged', async () => {
    const { apiFetch } = await load(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    await expect(apiFetch('/orders')).resolves.toEqual({ ok: 1 });
  });
});
