// Merge with main (2 Dec 2026) — owner decision: a QR guest may order through a table session, or,
// for a hotel without table sessions, only when the hotel has working online payment (they pay
// online). Otherwise the QR menu is view-only with a "please order with our staff" note. QR ordering
// must be switched on in every case. The browser test B4-5b covers the behaviour end to end.
import fs from 'fs';
import path from 'path';

const read = (p: string) => fs.readFileSync(path.join(__dirname, '../../..', p), 'utf8');

describe('QR ordering rule (table sessions, or online payment)', () => {
  const menu = read('backend/src/routes/menuRoutes.ts');
  const card = read('qr/src/components/menu/ProductCard.tsx');
  const page = read('qr/src/pages/MenuPage.tsx');

  it('the public menu says whether online payment works, with the same check as placing an order', () => {
    expect(menu).toMatch(/PaymentGatewayConfig\.findOne\(\{ hotelId, isActive: true, isDeleted: false \}, \{ gatewayType: 1 \}\)\.lean\(\)/);
    expect(menu).toMatch(/const onlinePayment = !!gwConfig && GatewayFactory\.isRegistered\(\(gwConfig as any\)\.gatewayType\);/);
    expect(menu).toMatch(/qrOrdering:\s+hf\.qrOrdering !== false,[\s\S]{0,300}onlinePayment,\r?\n\s+\},/);
    // placing an order still refuses without a working gateway (the menu rule is not the only guard)
    expect(menu).toMatch(/code:\s+'NO_PAYMENT_GATEWAY'/);
  });

  it('menu cards and the menu page use the same rule', () => {
    expect(card).toMatch(/const canOrder = !orderingOff && \(features\?\.tableSessions === true \|\| features\?\.onlinePayment === true\);/);
    expect(card).toMatch(/onClick=\{\(\) => !isSoldOut && canOrder && onClick\(product\)\}/);
    expect(page).toMatch(/const canOrder\s+= !orderingOff && \(tableSessions \|\| features\?\.onlinePayment === true\);/);
    expect(page).toMatch(/\{orderingOff \? \([\s\S]*?Ordering from your phone is not available here[\s\S]*?\) : !canOrder && \([\s\S]*?Please order with our staff or at the counter\./);
  });

  it('no merge leftovers', () => {
    for (const s of [menu, card, page]) expect(s).not.toMatch(/^(<<<<<<<|=======|>>>>>>>)/m);
  });
});
