import { Platform } from 'react-native';
import { APP_VERSION } from './constants';

// Real installed version (e.g. "1.5.29") from the native build. APP_VERSION in constants is the
// expo-updates runtime version and stays "1.5.2", so it must not be shown or compared as the app version.
let nativeVersion: string | null = null;
try {
  // expo-application is already linked natively (pulled in by expo-notifications).
  nativeVersion = require('expo-application').nativeApplicationVersion ?? null;
} catch { nativeVersion = null; }

export const INSTALLED_VERSION: string = nativeVersion || APP_VERSION;

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Human device label, e.g. "Vivo V2250" — so each phone is recognisable in Trusted Devices. */
export function deviceLabel(): string {
  const c: any = (Platform as any).constants || {};
  if (Platform.OS === 'android') {
    const brand = cap(String(c.Brand || c.Manufacturer || '').trim());
    const model = String(c.Model || '').trim();
    const name = model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
    return name || 'Android device';
  }
  if (Platform.OS === 'ios') return c.interfaceIdiom === 'pad' ? 'iPad' : 'iPhone';
  return 'POS Device';
}

export function osLabel(): string {
  const c: any = (Platform as any).constants || {};
  if (Platform.OS === 'android') return c.Release ? `Android ${c.Release}` : 'Android';
  return `${Platform.OS} ${String(Platform.Version)}`;
}
