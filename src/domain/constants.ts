export const CHAIN_IDS = ['leclerc', 'carrefour', 'superu'] as const;
export type ChainId = (typeof CHAIN_IDS)[number];

export const MATCH_LEVELS = ['IDENTICAL', 'EQUIVALENT', 'SIMILAR', 'NOT_COMPARABLE'] as const;
export type MatchLevel = (typeof MATCH_LEVELS)[number];

/** Tri des résultats. `PRICE_PER_KG|PRICE_PER_LITER|PRICE_PER_UNIT` sont des alias de `NORMALIZED_PRICE`. */
export const SORT_OPTIONS = ['NORMALIZED_PRICE', 'PACKAGE_PRICE', 'MATCH', 'PRICE_PER_KG', 'PRICE_PER_LITER', 'PRICE_PER_UNIT'] as const;
export type SortOption = (typeof SORT_OPTIONS)[number];
export type SortKey = 'NORMALIZED_PRICE' | 'PACKAGE_PRICE' | 'MATCH';

export function canonicalSort(sort: SortOption | undefined): SortKey {
  if (sort === 'PACKAGE_PRICE' || sort === 'MATCH') return sort;
  return 'NORMALIZED_PRICE';
}

export const MAX_RADIUS_KM = 30;
export const MAX_STORES_PER_COMPARISON = 10;
export const MAX_RESULTS_PER_SOURCE = 60;
export const CURRENCY = 'EUR';
