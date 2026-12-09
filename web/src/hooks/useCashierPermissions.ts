import { useMemo } from 'react';
import { getPermissions, permissionsForRole, type CashierPermissions } from '../utils/cashierPermissions';
import { getCashierId } from '../utils/cashierIdentity';
import { useAuth } from '../context/AuthContext';

// Returns the permissions for whoever is using the billing screen.
// Cashiers: read once on mount (deny-by-default). Hotel admins: everything — they are the
// ones who grant these, and the server already lets an admin discount without a cap.
export function useCashierPermissions(): CashierPermissions {
  const { role } = useAuth();
  return useMemo(() => permissionsForRole(role, getPermissions(getCashierId())), [role]);
}
