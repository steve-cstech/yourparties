// Pure icon-guessing logic for bring-list items: no React, no JSX, so server
// modules (validation.ts) and client components (the host icon picker) can share
// the key list without dragging a component module in. The components that render
// these keys live in src/components/icons.tsx.

export const ITEM_ICON_KEYS = [
  'leaf', 'burger', 'sausage', 'bread', 'plate', 'cake', 'glass', 'bottle',
  'ice', 'flame', 'dice', 'gift', 'balloon',
] as const

export type ItemIconKey = (typeof ITEM_ICON_KEYS)[number]

export const ITEM_ICON_LABELS: Record<ItemIconKey, string> = {
  leaf: 'Salad & veg',
  burger: 'Burgers',
  sausage: 'Sausages',
  bread: 'Bread & buns',
  plate: 'Mains',
  cake: 'Dessert',
  glass: 'Fizz & wine',
  bottle: 'Beer & soft drinks',
  ice: 'Ice',
  flame: 'Charcoal & gas',
  dice: 'Games & extras',
  gift: 'Gifts',
  balloon: 'Decorations',
}

// Order matters — first match wins. It resolves the ambiguous cases on purpose:
// "Ice" before drinks, "Prosecco" before the generic drink rule, "Veggie
// sausages" before "veg", "Burger buns" → burger, and the two lookaheads keep
// "Ice cream"/"Ice lollies" off the ice rule and "Cheesecake" off the cheese one
// (desserts, all common enough on a list to be worth it). Known, accepted trade-offs
// (hosts can override): "Burger buns" → burger, "gift wrap" → bread (the
// word-anchored `\bwraps?\b` matches the bread rule first), "Chicken wings" →
// burger (burger stands for mains/meat). The word anchor is load-bearing: a plain
// `wraps?` also matched the "Wrapped" in "Wrapped gift", sending that item to
// bread instead of gift. Don't add more
// regexes to fix the remaining trade-offs.
const ITEM_ICON_RULES: [RegExp, ItemIconKey][] = [
  [/\bice\b(?![ -]?(?:cream|lolly|lollies))|ice cubes?|cool ?box|cooler/i, 'ice'],
  [/prosecco|champagne|fizz|wine|cocktail|spritz|\bgin\b|bubbly/i, 'glass'],
  [/beer|cider|lager|juice|cola|soda|lemonade|water|mixers?|drink|mulled|hot choc/i, 'bottle'],
  [/sausage|bangers?|hot ?dogs?|chipolata|frankfurter/i, 'sausage'],
  [/burger|patt(y|ies)|kebab|steak|chicken|ribs|meat|bbq/i, 'burger'],
  [/\bbuns?\b|bread|rolls?|baps?|baguette|pitta|\bwraps?\b|crisps|tortilla/i, 'bread'],
  [/salad|slaw|veg|dips?|hummus|fruit|cheese(?!cake)|crudit/i, 'leaf'],
  [/dessert|cake|ice[ -]?cream|lolly|lollies|pudding|\bpies?\b|sweets?|cookie|biscuit|brownie|marshmallow|chocolate|toffee/i, 'cake'],
  [/charcoal|\blogs?\b|firewood|candle|sparkler|lighter|fire/i, 'flame'],
  [/game|playing cards|speaker|quiz|music/i, 'dice'],
  [/gift|present|\bcard\b|prize|wrap/i, 'gift'],
  [/decoration|balloon|banner|bunting|party bag/i, 'balloon'],
]

export function guessItemIcon(name: string): ItemIconKey {
  return ITEM_ICON_RULES.find(([re]) => re.test(name))?.[1] ?? 'plate'
}
