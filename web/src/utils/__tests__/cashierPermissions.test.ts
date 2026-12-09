// Admin saw "Discount: Not permitted" on the billing screen although the server lets an admin
// apply any discount. Admins now get every cashier permission; cashiers are unchanged.
import { describe, it, expect } from 'vitest';
import { DEFAULT_PERMISSIONS, permissionsForRole } from '../cashierPermissions';

describe('permissionsForRole', () => {
  it('admin gets every permission, including discount', () => {
    const p = permissionsForRole('admin', DEFAULT_PERMISSIONS);
    expect(p.canApplyDiscount).toBe(true);
    expect(Object.values(p).every(Boolean)).toBe(true);
    expect(Object.keys(p).sort()).toEqual(Object.keys(DEFAULT_PERMISSIONS).sort());
  });

  it('cashier keeps deny-by-default (no discount)', () => {
    expect(permissionsForRole('cashier', DEFAULT_PERMISSIONS)).toEqual(DEFAULT_PERMISSIONS);
    expect(permissionsForRole('cashier', DEFAULT_PERMISSIONS).canApplyDiscount).toBe(false);
  });

  it('other or missing roles are not elevated', () => {
    for (const r of ['waiter', 'kitchen', 'superadmin', null, undefined]) {
      expect(permissionsForRole(r, DEFAULT_PERMISSIONS)).toEqual(DEFAULT_PERMISSIONS);
    }
  });
});
