// Same root cause as P4-TBL-01, in purchasing. GRN, VendorPayment and VendorReturn have a unique index
// on { hotelId, idempotencyKey } (sparse). A compound sparse index still indexes a missing / null key as
// null, so a hotel could save only ONE record without a client key; the next failed with E11000.
// A record without a client key now gets its own `auto:<ObjectId>` key. Index and data unchanged.
import GRN from '../../src/models/GRN';
import VendorPayment from '../../src/models/VendorPayment';
import VendorReturn from '../../src/models/VendorReturn';

describe('purchasing records without a client key can exist more than once per hotel', () => {
  for (const [name, M] of [['GRN', GRN], ['VendorPayment', VendorPayment], ['VendorReturn', VendorReturn]] as const) {
    it(`${name}: a record without a key gets its own, never null`, () => {
      const a = new (M as any)({}).idempotencyKey;
      const b = new (M as any)({}).idempotencyKey;
      expect(a).toMatch(/^auto:[0-9a-f]{24}$/);
      expect(b).toMatch(/^auto:[0-9a-f]{24}$/);
      expect(a).not.toBe(b);
    });

    it(`${name}: a client key is kept as sent`, () => {
      expect(new (M as any)({ idempotencyKey: 'client-key-1' }).idempotencyKey).toBe('client-key-1');
    });

    it(`${name}: the unique index is unchanged`, () => {
      const idx = (M as any).schema.indexes().find(([k]: any[]) => k.idempotencyKey === 1);
      expect(idx?.[1]).toMatchObject({ unique: true, sparse: true });
    });
  }
});
