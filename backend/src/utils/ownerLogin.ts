// Login the hotel owner chooses on the registration form (Dec 2026).
// The chosen ID and password wait on the pending hotel in requestedAdminId / requestedPasswordHash
// and only become the real login (adminId / adminPasswordHash) when Super Admin approves.
// Everything else keeps treating "has an adminId" as "approved".
import Hotel from '../models/Hotel';

export const LOGIN_ID_MIN = 4;
export const LOGIN_ID_MAX = 20;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64; // bcrypt only reads the first 72 bytes

/** Lower-case, trimmed. Login IDs are compared without regard to case. */
export function normalizeLoginId(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/** Problem with a chosen login ID, in plain words; null when it is fine. */
export function loginIdProblem(id: string): string | null {
  if (id.length < LOGIN_ID_MIN || id.length > LOGIN_ID_MAX) {
    return `Login ID must be ${LOGIN_ID_MIN} to ${LOGIN_ID_MAX} letters or numbers`;
  }
  if (!/^[a-z0-9]+$/.test(id)) return 'Login ID can only have letters and numbers (no spaces or symbols)';
  if (!/[a-z]/.test(id)) return 'Login ID must have at least one letter';
  // The system makes IDs like DIN123456; a chosen ID must never look like one.
  if (/^din\d+$/.test(id)) return 'Login ID cannot start with "din" followed only by numbers';
  return null;
}

/** Same rule as "Change password" in Settings. */
export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < PASSWORD_MIN) {
    return `Password must be at least ${PASSWORD_MIN} characters with letters and numbers`;
  }
  if (pw.length > PASSWORD_MAX) return `Password can be at most ${PASSWORD_MAX} characters`;
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
    return `Password must be at least ${PASSWORD_MIN} characters with letters and numbers`;
  }
  return null;
}

/** True when another hotel already uses or has asked for this ID (any letter case). */
export async function loginIdTaken(id: string, exceptHotelId?: string): Promise<boolean> {
  // id passed loginIdProblem, so it is only [a-z0-9] and safe inside a RegExp.
  const exact = new RegExp(`^${id}$`, 'i');
  const filter: Record<string, unknown> = { $or: [{ adminId: exact }, { requestedAdminId: id }] };
  if (exceptHotelId) filter._id = { $ne: exceptHotelId };
  return Boolean(await Hotel.exists(filter));
}

export type LoginLookup =
  | { kind: 'found'; hotel: any }
  | { kind: 'none' }
  | { kind: 'email-shared' };

/**
 * Finds the hotel for the "Admin ID or email" box on the login page.
 * - Admin ID: exact first (old IDs like DIN123456), then lower-case (chosen IDs).
 * - Email: only when exactly one hotel has it; if several do, the owner must use the Admin ID.
 */
export async function findHotelForLogin(userId: string): Promise<LoginLookup> {
  const typed = userId.trim();
  if (!typed) return { kind: 'none' };

  if (typed.includes('@')) {
    const matches = await Hotel.find({ email: typed.toLowerCase() }).select('+requestedPasswordHash').limit(2);
    if (matches.length === 1) return { kind: 'found', hotel: matches[0] };
    if (matches.length > 1) return { kind: 'email-shared' };
    return { kind: 'none' };
  }

  let hotel: any = await Hotel.findOne({ adminId: typed });
  const lower = typed.toLowerCase();
  if (!hotel && lower !== typed) hotel = await Hotel.findOne({ adminId: lower });
  // Not approved yet: the chosen ID is still waiting on the registration.
  if (!hotel) hotel = await Hotel.findOne({ requestedAdminId: lower }).select('+requestedPasswordHash');
  return hotel ? { kind: 'found', hotel } : { kind: 'none' };
}
