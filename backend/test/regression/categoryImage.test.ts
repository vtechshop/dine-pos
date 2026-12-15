/**
 * Categories can carry an optional photo for the POS category tile.
 * The field is additive (old categories simply have none) and only accepts a
 * plain web link, so nothing else can be stored in it.
 */
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import Category from '../../src/models/Category';

const hotelId = new mongoose.Types.ObjectId();
const errorsFor = (image?: unknown) =>
  new Category({ hotelId, name: 'Milkshakes', ...(image === undefined ? {} : { image }) }).validateSync()?.errors ?? {};

describe('Category photo field', () => {
  it('is optional and defaults to empty for categories without a photo', () => {
    const c = new Category({ hotelId, name: 'Tea' });
    expect(c.validateSync()).toBeUndefined();
    expect(c.image).toBe('');
  });

  it('accepts an uploaded image link', () => {
    expect(errorsFor('https://res.cloudinary.com/demo/image/upload/v1/hotel-pos/products/shake.jpg')).toEqual({});
    expect(errorsFor('')).toEqual({});
  });

  it.each([
    ['javascript:alert(1)'],
    ['data:image/png;base64,AAAA'],
    ['/relative/path.png'],
    ['https://example.com/a b.png'],
    ['https://example.com/"onerror=x'],
  ])('rejects %s', (bad) => {
    expect(errorsFor(bad)).toHaveProperty('image');
  });

  it('rejects overly long links', () => {
    expect(errorsFor('https://example.com/' + 'a'.repeat(2100))).toHaveProperty('image');
  });

  it('PUT /api/categories/:id saves the photo field with validators on, still admin-only', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/routes/categoryRoutes.ts'), 'utf8');
    expect(src).toMatch(/const \{ name, color, icon, image, sortOrder, isActive \} = req\.body;/);
    expect(src).toMatch(/if \(image\s+!== undefined\) update\.image/);
    expect(src).toMatch(/router\.put\('\/:id', requireAdmin,/);
    expect(src).toMatch(/router\.post\('\/', requireAdmin,/);
    expect(src).toMatch(/runValidators: true/);
    // Creating a category keeps the photo too (either the whole body or an explicit field list with image)
    expect(src).toMatch(/new Category\(\{ \.\.\.req\.body|fields\.image\s+= /);
  });
});
