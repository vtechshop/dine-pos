// Keeps what the admin is typing when the saved settings are loaded again in the background
// (while a hotel waits for approval they reload every minute, which used to blank the form).

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The form after a reload. A field takes the newly loaded value only if it was not changed since
 * the last load, or if it still holds exactly what was just sent to the server (`sent`), so the
 * server's cleaned-up value shows after Save. Any other typing stays.
 */
export function mergeDraft<T extends object>(draft: T, base: T, next: T, sent: Partial<T> | null = null): T {
  const out = { ...next };
  for (const k of Object.keys({ ...next, ...draft }) as (keyof T)[]) {
    const untouched = same(draft[k], base[k]);
    const saved = sent !== null && k in sent && same(draft[k], sent[k]);
    if (!untouched && !saved) out[k] = draft[k];
  }
  return out;
}
