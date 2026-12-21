// Setup lock (owner, 19 Dec 2026: "everything should be locked until they finish their setup").
// A hotel admin can only use the setup pages until the first 4 "Get started" steps are done:
// hotel details, tables, menu categories, menu items. Adding a cashier and the first order stay
// optional. Applies to every hotel (owner's choice), and only to the hotel admin's screens.
// Pure — tested in utils/__tests__/setupLock.test.ts.
import type { SetupStep } from './getStarted';

export const REQUIRED_STEP_KEYS = ['details', 'legal', 'tables', 'categories', 'items'] as const;

/**
 * The steps that must be done before the rest of DinePOS opens. The tables step is left out
 * when the hotel's plan has Tables turned off: those hotels cannot add tables at all.
 */
export function lockSteps(steps: SetupStep[], features?: { tables?: boolean } | null): SetupStep[] {
  const tablesOn = features?.tables !== false;
  return steps.filter(s =>
    (REQUIRED_STEP_KEYS as readonly string[]).includes(s.key) && (s.key !== 'tables' || tablesOn));
}

export function isSetupLocked(steps: SetupStep[], features?: { tables?: boolean } | null): boolean {
  return lockSteps(steps, features).some(s => !s.done);
}

/** Pages that stay open while locked: the ones needed to finish the steps, plus help and the plan. */
const OPEN_PREFIXES = ['/dashboard', '/tables', '/products', '/modifiers', '/settings', '/help', '/subscription', '/ai-menu-import'];

export function pathOpenWhileLocked(pathname: string): boolean {
  return OPEN_PREFIXES.some(p => pathname === p || pathname.startsWith(`${p}/`));
}

// Setting up before approval (owner, 21 Dec 2026): the owner can sign in while the registration
// is pending, but only the setup pages work (the server enforces it). AI menu import (paid) and
// the plan page wait for approval too. DinePOS stays locked until approved, even with all steps done.
const CLOSED_WHILE_PENDING = ['/ai-menu-import', '/subscription'];

export function pathOpenWhilePending(pathname: string): boolean {
  if (CLOSED_WHILE_PENDING.some(p => pathname === p || pathname.startsWith(`${p}/`))) return false;
  return pathOpenWhileLocked(pathname);
}
