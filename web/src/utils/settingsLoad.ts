import { ApiError } from '../api/client';

/** Waits between automatic retries when the hotel settings fail to load after login. */
export const SETTINGS_RETRY_DELAYS_MS = [3_000, 10_000, 30_000] as const;

/** Plain-language reason shown on the Settings page when the settings could not be loaded. */
export function settingsLoadErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429) return 'The server is busy. Wait a moment and try again.';
    if (err.status === 401 || err.status === 403) return 'Your login has expired. Log out and log in again.';
    if (err.status >= 500) return 'The server had a problem. Try again in a minute.';
    return err.message || `The server answered ${err.status}.`;
  }
  return 'Could not reach the server. Check the internet connection and try again.';
}
