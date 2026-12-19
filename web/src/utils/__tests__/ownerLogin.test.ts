// Registration form rules for the owner-chosen login (Dec 2026). Must match the server
// (backend/src/utils/ownerLogin.ts, tested in backend/test/regression/ownerChosenLogin.test.ts).
import { describe, it, expect } from 'vitest';
import { cleanLoginId, loginIdProblem, passwordProblem } from '../ownerLogin';

describe('owner-chosen login rules', () => {
  it('cleans what is typed: no spaces, lower-case, at most 20', () => {
    expect(cleanLoginId(' Bava Hotel ')).toBe('bavahotel');
    expect(cleanLoginId('A'.repeat(30))).toHaveLength(20);
  });

  it('login ID rules', () => {
    expect(loginIdProblem('bavahotel')).toBeNull();
    expect(loginIdProblem('abc')).toMatch(/4 to 20/);
    expect(loginIdProblem('bava-hotel')).toMatch(/letters and numbers/);
    expect(loginIdProblem('12345')).toMatch(/at least one letter/);
    expect(loginIdProblem('din123456')).toMatch(/din/);
  });

  it('password rules', () => {
    expect(passwordProblem('bava2026')).toBeNull();
    expect(passwordProblem('bava')).toMatch(/at least 8/);
    expect(passwordProblem('bavahotel')).toMatch(/letters and numbers/);
    expect(passwordProblem('a1'.repeat(33))).toMatch(/at most 64/);
  });
});
