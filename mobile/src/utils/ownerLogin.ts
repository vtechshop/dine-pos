// Rules for the login an owner chooses on the registration form.
// Same rules as the web form and the server (backend/src/utils/ownerLogin.ts); the server has the final say.

export const LOGIN_ID_MIN = 4;
export const LOGIN_ID_MAX = 20;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;

/** What the owner types, as it will be saved: no spaces, lower-case. */
export function cleanLoginId(raw: string): string {
  return raw.replace(/\s+/g, '').toLowerCase().slice(0, LOGIN_ID_MAX);
}

export function loginIdProblem(id: string): string | null {
  if (id.length < LOGIN_ID_MIN || id.length > LOGIN_ID_MAX) {
    return `Login ID must be ${LOGIN_ID_MIN} to ${LOGIN_ID_MAX} letters or numbers`;
  }
  if (!/^[a-z0-9]+$/.test(id)) return 'Login ID can only have letters and numbers (no spaces or symbols)';
  if (!/[a-z]/.test(id)) return 'Login ID must have at least one letter';
  if (/^din\d+$/.test(id)) return 'Login ID cannot start with "din" followed only by numbers';
  return null;
}

export function passwordProblem(pw: string): string | null {
  if (pw.length > PASSWORD_MAX) return `Password can be at most ${PASSWORD_MAX} characters`;
  if (pw.length < PASSWORD_MIN || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
    return `Password must be at least ${PASSWORD_MIN} characters with letters and numbers`;
  }
  return null;
}
