/* eslint-disable */
// CI only: registers and approves a throwaway hotel on the local CI backend
// and prints a hotel-admin bearer token for the ZAP scan. Never point this at
// production.
//
// Usage: API_URL=http://localhost:5000 SUPER_ADMIN_ID=.. SUPER_ADMIN_PASS=.. node automation/security/zap-auth.js
const API = process.env.API_URL || 'http://localhost:5000';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API)) {
  console.error('[zap-auth] refusing to run against a non-local API');
  process.exit(1);
}
const sa = { 'x-super-admin-id': process.env.SUPER_ADMIN_ID || '', 'x-super-admin-pass': process.env.SUPER_ADMIN_PASS || '' };

async function call(method, path, body, headers = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}`);
  return json;
}

(async () => {
  const phone = '9' + String(Date.now()).slice(-9);
  const reg = await call('POST', '/api/hotels/register', {
    hotelName: 'ZAP Scan Hotel', ownerName: 'ZAP Owner', phone,
    email: `zap.${Date.now()}@example.com`, businessType: 'restaurant',
    state: 'Maharashtra', city: 'Mumbai', address: 'ZAP Test Address',
  });
  const hotelId = reg.hotelId || (reg.hotel && reg.hotel._id) || reg._id || (reg.data && reg.data._id);
  const appr = await call('PUT', `/api/superadmin/hotels/${hotelId}/approve`,
    { plan: 'basic', trialDays: 14, features: { ai: true, ingredients: true, supplyChain: true, payment: true } }, sa);
  const c = appr.credentials || appr.hotel || appr;
  const login = await call('POST', '/api/auth/login', { userId: c.adminId || (c.admin && c.admin.userId), password: c.password || (c.admin && c.admin.password) });
  process.stdout.write(login.token || login.accessToken);
})().catch((e) => { console.error('[zap-auth]', e.message); process.exit(1); });
