// Guided setup (Dec 2026): after a table, category or dish is saved, apiFetch tells the app so the
// setup guide can show its "Next" button without the admin leaving the page.
import { describe, it, expect, afterEach, vi } from 'vitest';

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

async function load(status: number) {
  vi.resetModules();
  const events: { type: string; detail: unknown }[] = [];
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('window', {
    location: { pathname: '/tables', replace: vi.fn() },
    dispatchEvent: (e: CustomEvent) => { events.push({ type: e.type, detail: e.detail }); return true; },
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status })));
  return { mod: await import('../client'), events };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('apiFetch "saved" signal', () => {
  it('fires after a successful change, with the path', async () => {
    const { mod, events } = await load(201);
    await mod.apiFetch('/tables', { method: 'POST', body: '{}' });
    expect(events).toEqual([{ type: mod.SAVED_EVENT, detail: { path: '/tables', method: 'POST' } }]);
  });

  it('does not fire for reads or failed saves', async () => {
    const ok = await load(200);
    await ok.mod.apiFetch('/tables');
    expect(ok.events).toEqual([]);
    const bad = await load(400);
    await bad.mod.apiFetch('/tables', { method: 'POST', body: '{}' }).catch(() => {});
    expect(bad.events).toEqual([]);
  });
});
