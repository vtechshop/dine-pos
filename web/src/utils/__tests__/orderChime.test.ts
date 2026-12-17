// Owner request (Dec 2026): "make sound for new order". The old alert was one 0.4 s beep at low
// volume, easy to miss. Now: a ding-dong rung three times, louder, not for bills placed on the
// same screen.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

class FakeParam {
  calls: Array<[string, number, number]> = [];
  setValueAtTime(v: number, t: number) { this.calls.push(['set', v, t]); }
  exponentialRampToValueAtTime(v: number, t: number) { this.calls.push(['ramp', v, t]); }
}
class FakeNode { connect() {} }
class FakeOsc extends FakeNode {
  type = 'sine'; frequency = new FakeParam(); started: number[] = []; stopped: number[] = [];
  start(t: number) { this.started.push(t); }
  stop(t: number) { this.stopped.push(t); }
}
class FakeGain extends FakeNode { gain = new FakeParam(); }

let created: FakeAudioContext[] = [];
class FakeAudioContext {
  state: 'running' | 'suspended' = 'suspended';
  currentTime = 10;
  destination = {};
  oscs: FakeOsc[] = [];
  gains: FakeGain[] = [];
  resumes = 0;
  constructor() { created.push(this); }
  createOscillator() { const o = new FakeOsc(); this.oscs.push(o); return o; }
  createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
  resume() { this.resumes++; this.state = 'running'; return Promise.resolve(); }
}

async function load(withAudio = true) {
  vi.resetModules();
  created = [];
  vi.stubGlobal('window', withAudio ? { AudioContext: FakeAudioContext } : {});
  return import('../orderChime');
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('new-order chime', () => {
  it('rings ding-dong three times (6 bell notes), well above the old 0.35 volume', async () => {
    const m = await load();
    m.playNewOrderChime();
    const c = created[0];
    expect(m.CHIME_NOTES.map(n => n.freq)).toEqual([1318.5, 1046.5, 1318.5, 1046.5, 1318.5, 1046.5]);
    // each note = a fundamental + an octave overtone
    const fundamentals = c.oscs.filter((_, i) => i % 2 === 0);
    expect(fundamentals).toHaveLength(6);
    expect(fundamentals.map(o => o.frequency.calls[0][1])).toEqual(m.CHIME_NOTES.map(n => n.freq));
    const starts = fundamentals.map(o => +(o.started[0] - c.currentTime).toFixed(2));
    expect(starts).toEqual([0.05, 0.35, 0.95, 1.25, 1.85, 2.15]);
    const peak = Math.max(...c.gains.flatMap(g => g.gain.calls.filter(x => x[0] === 'ramp').map(x => x[1])));
    expect(peak).toBeGreaterThan(0.35);
  });

  it('uses one shared audio context and wakes it if the browser had paused it', async () => {
    const m = await load();
    m.playNewOrderChime();
    m.playNewOrderChime();
    expect(created).toHaveLength(1);
    expect(created[0].resumes).toBe(1);
  });

  it('unlockOrderSound resumes the paused context on the first click', async () => {
    const m = await load();
    m.unlockOrderSound();
    expect(created[0].state).toBe('running');
    m.unlockOrderSound();
    expect(created[0].resumes).toBe(1);
  });

  it('does nothing (and never throws) where sound is not available', async () => {
    const m = await load(false);
    expect(() => { m.playNewOrderChime(); m.unlockOrderSound(); }).not.toThrow();
  });
});

describe('orders placed on this screen do not ring', () => {
  let m: typeof import('../orderChime');
  beforeEach(async () => { m = await load(); m._resetOwnOrders(); });

  it('remembers an order this screen created', () => {
    m.markOwnOrder('abc', 1_000);
    expect(m.isOwnOrder('abc', 2_000)).toBe(true);
    expect(m.isOwnOrder('other', 2_000)).toBe(false);
  });

  it('forgets it after two minutes', () => {
    m.markOwnOrder('abc', 0);
    expect(m.isOwnOrder('abc', 120_000)).toBe(true);
    expect(m.isOwnOrder('abc', 120_001)).toBe(false);
  });

  it('ignores empty ids and matches ids given as objects or strings', () => {
    m.markOwnOrder(undefined); m.markOwnOrder(null); m.markOwnOrder('');
    expect(m.isOwnOrder('undefined')).toBe(false);
    m.markOwnOrder({ toString: () => '65f0c0ffee' });
    expect(m.isOwnOrder('65f0c0ffee')).toBe(true);
  });

  it('waits long enough for our own request to come back before deciding', () => {
    expect(m.OWN_ORDER_WAIT_MS).toBeGreaterThanOrEqual(1_500);
  });
});
