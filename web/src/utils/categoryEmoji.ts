// Picks a food emoji for a POS category tile from the category's name, so tiles
// without an uploaded photo still show a picture. First match wins, so specific
// dishes come before ingredients (e.g. "Chicken Fried Rice" → rice, not chicken)
// and broad groups (starters, drinks, combos) come last.
const RULES: Array<[RegExp, string]> = [
  [/ice ?creams?|sundae|kulfi|gelato/, '🍨'],
  [/falooda/, '🍧'],
  [/milk ?shakes?|shakes?\b|smoothie|thick ?shake/, '🥤'],
  [/mocktail|mojito|juice|cooler|lemonade|\blime\b|soda/, '🍹'],
  [/coffee|hot (drinks?|beverages?)/, '☕'],
  [/\btea\b|\bteas\b|\bchai\b/, '☕'],
  [/lassi|\bmilk\b|badam/, '🥛'],
  [/cakes?\b|pastr|dessert|sweets?\b|brownie|halwa|gulab|jamun|rasmalai|payasam|kheer/, '🍰'],
  [/biryani|briyani|meals?\b|thali/, '🍛'],
  [/fried rice|\brice\b|pulao|pulav/, '🍚'],
  [/momos?\b|dumpling/, '🥟'],
  [/fries|french fry/, '🍟'],
  [/burger/, '🍔'],
  [/pizza/, '🍕'],
  [/sandwich/, '🥪'],
  [/wraps?\b|rolls?\b|shawarma|kathi|frankie/, '🌯'],
  [/pasta|spaghetti/, '🍝'],
  [/noodle|maggi|chow ?mein|hakka|ramen/, '🍜'],
  [/soups?\b/, '🍲'],
  [/salad/, '🥗'],
  [/dosa|uttapam|appam/, '🥞'],
  [/parotta|porotta|paratha|\broti|naan|chapat|kulcha|breads?\b|kothu/, '🫓'],
  [/chinese/, '🥡'],
  [/\beggs?\b|omelet|breakfast/, '🍳'],
  [/prawn|shrimp/, '🦐'],
  [/fish|sea ?food|crab/, '🐟'],
  [/chicken|wings?\b|tandoor|kebab|kabab|tikka|grill|bbq|barbe/, '🍗'],
  [/mutton|lamb|goat|beef|meat/, '🍖'],
  [/curry|curries|gravy|gravies|masala|paneer|\bdal\b|sabzi|kurma|korma/, '🥘'],
  [/starters?|snacks?|appeti|chaat|pakod|bajji|bhaji|samosa|manchurian|\b65\b/, '🍢'],
  [/drinks?|beverages?|cola|soft/, '🥤'],
  [/combos?|platter|family pack|special/, '🍱'],
];

export const DEFAULT_CATEGORY_EMOJI = '🍽️';

export function categoryEmoji(name: string): string {
  const n = (name || '').toLowerCase();
  for (const [re, emoji] of RULES) if (re.test(n)) return emoji;
  return DEFAULT_CATEGORY_EMOJI;
}
