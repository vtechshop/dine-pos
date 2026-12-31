import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Settings } from '../types';
import { mergeDraft } from '../utils/draft';

/**
 * Form state for one Settings section. When the settings load again, only fields the admin has
 * not touched change (see utils/draft.ts).
 * Call `markSent(data)` once a save succeeded, before settings are reloaded; `discard(...)` to
 * drop the typing in some fields so they take the saved value again (used by "Reset").
 */
export function useSettingsDraft<T extends object>(settings: Settings, toDraft: (s: Settings) => T): {
  d: T;
  setD: Dispatch<SetStateAction<T>>;
  markSent: (data: Partial<T>) => void;
  discard: (...fields: (keyof T)[]) => void;
} {
  const [d, setD] = useState<T>(() => toDraft(settings));
  const base = useRef<T>(d);
  const sent = useRef<Partial<T> | null>(null);
  const toDraftRef = useRef(toDraft);
  toDraftRef.current = toDraft;

  useEffect(() => {
    const next = toDraftRef.current(settings);
    const prevBase = base.current;
    const justSent = sent.current;
    base.current = next;
    sent.current = null;
    setD(cur => mergeDraft(cur, prevBase, next, justSent));
  }, [settings]);

  const markSent = useCallback((data: Partial<T>) => { sent.current = data; }, []);
  const discard = useCallback((...fields: (keyof T)[]) => {
    const saved = base.current;
    setD(cur => {
      const out = { ...cur };
      for (const f of fields.length ? fields : (Object.keys(saved) as (keyof T)[])) out[f] = saved[f];
      return out;
    });
  }, []);

  return { d, setD, markSent, discard };
}
