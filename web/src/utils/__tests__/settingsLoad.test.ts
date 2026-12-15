import { describe, it, expect } from 'vitest';
import { ApiError } from '../../api/client';
import { SETTINGS_RETRY_DELAYS_MS, settingsLoadErrorText } from '../settingsLoad';

// The Settings page used to stay on "Loading settings…" for ever when the one settings request
// made at login failed. It now shows one of these reasons with a Try again button.
describe('settings load errors', () => {
  it('explains a busy server (rate limited)', () => {
    expect(settingsLoadErrorText(new ApiError(429, 'Too many requests'))).toMatch(/busy/i);
  });
  it('explains an expired login', () => {
    expect(settingsLoadErrorText(new ApiError(401, 'Unauthorized'))).toMatch(/log in again/i);
    expect(settingsLoadErrorText(new ApiError(403, 'Forbidden'))).toMatch(/log in again/i);
  });
  it('explains a server error', () => {
    expect(settingsLoadErrorText(new ApiError(500, 'boom'))).toMatch(/server had a problem/i);
    expect(settingsLoadErrorText(new ApiError(503, ''))).toMatch(/server had a problem/i);
  });
  it('shows the server message for other answers', () => {
    expect(settingsLoadErrorText(new ApiError(404, 'Hotel not found'))).toBe('Hotel not found');
  });
  it('explains a network failure', () => {
    expect(settingsLoadErrorText(new TypeError('Failed to fetch'))).toMatch(/internet connection/i);
  });
  it('retries a few times, waiting longer each time', () => {
    expect(SETTINGS_RETRY_DELAYS_MS.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < SETTINGS_RETRY_DELAYS_MS.length; i++) {
      expect(SETTINGS_RETRY_DELAYS_MS[i]).toBeGreaterThan(SETTINGS_RETRY_DELAYS_MS[i - 1]);
    }
  });
});
