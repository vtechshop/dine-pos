// POS category tiles showed a plain fork icon (or a random dish photo) for most
// categories. Tiles now get a food icon picked from the category name.
import { describe, it, expect } from 'vitest';
import { categoryEmoji, DEFAULT_CATEGORY_EMOJI } from '../categoryEmoji';

describe('categoryEmoji', () => {
  it.each([
    ['Milkshakes', '🥤'],
    ['MILK SHAKES', '🥤'],
    ['Ice Creams', '🍨'],
    ['Andra Meals', '🍛'],
    ['Chicken Biryani', '🍛'],
    ['Chicken Fried Rice', '🍚'],
    ['Momos', '🥟'],
    ['French Fries', '🍟'],
    ['Tea', '☕'],
    ['Black Tea', '☕'],
    ['Coffee', '☕'],
    ['Mocktails', '🍹'],
    ['Fresh Juice', '🍹'],
    ['Desserts', '🍰'],
    ['Sandwiches', '🥪'],
    ['Maggi', '🍜'],
    ['Burgers', '🍔'],
    ['Pizza', '🍕'],
    ['Parotta', '🫓'],
    ['Chicken 65', '🍗'],
    ['Veg Starters', '🍢'],
    ['Soft Drinks', '🥤'],
    ['Fish Fry', '🐟'],
  ])('%s → %s', (name, emoji) => {
    expect(categoryEmoji(name)).toBe(emoji);
  });

  it('does not match words hidden inside other words', () => {
    expect(categoryEmoji('Veggie Delight')).not.toBe('🍳'); // "egg" inside "veggie"
    expect(categoryEmoji('Steak')).not.toBe('☕');          // "tea" inside "steak"
  });

  it('falls back to a plate for unknown or empty names', () => {
    expect(categoryEmoji('Miscellaneous')).toBe(DEFAULT_CATEGORY_EMOJI);
    expect(categoryEmoji('')).toBe(DEFAULT_CATEGORY_EMOJI);
  });
});
