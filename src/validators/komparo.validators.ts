import { CHAIN_IDS, ChainId, MAX_RADIUS_KM, MAX_STORES_PER_COMPARISON, SORT_OPTIONS, SortOption } from '../domain/constants';
import { Checker } from '../utils/validation';

export const STORE_ID_RE = /^(leclerc|carrefour|superu)-[nwr]\d{1,15}$/;

type Source = Record<string, any>;

export function validateStoreSearch(query: Source) {
  const c = new Checker();
  const data = {
    latitude: c.numeric(query, 'latitude', { required: true, min: -90, max: 90 }) as number,
    longitude: c.numeric(query, 'longitude', { required: true, min: -180, max: 180 }) as number,
    radiusKm: (c.numeric(query, 'radiusKm', { min: 0.5, max: MAX_RADIUS_KM }) ?? 10) as number,
    chains: (c.csvEnum(query, 'chains', CHAIN_IDS) ?? [...CHAIN_IDS]) as ChainId[],
  };
  c.done();
  return data;
}

export function validateStoreId(params: Source): string {
  const c = new Checker();
  const storeId = c.string(params, 'storeId', { required: true, max: 40, pattern: STORE_ID_RE }) as string;
  c.done();
  return storeId;
}

export function validateCompare(body: Source) {
  const c = new Checker();
  const data = {
    query: c.string(body, 'query', { required: true, min: 2, max: 120 }) as string,
    storeIds: c.stringArray(body, 'storeIds', { required: true, maxItems: MAX_STORES_PER_COMPARISON, maxLength: 40, pattern: STORE_ID_RE }) as string[],
    sortBy: (c.enum(body, 'sortBy', SORT_OPTIONS) ?? 'NORMALIZED_PRICE') as SortOption,
    forceRefresh: c.boolean(body, 'forceRefresh') ?? false,
    includeNotComparable: c.boolean(body, 'includeNotComparable') ?? false,
  };
  c.done();
  return data;
}

export function validatePreferences(body: Source) {
  const c = new Checker();
  const data = {
    chains: c.enumArray(body, 'chains', CHAIN_IDS),
    radiusKm: c.number(body, 'radiusKm', { min: 1, max: MAX_RADIUS_KM }) as number | undefined,
    favoriteStoreIds: c.stringArray(body, 'favoriteStoreIds', { maxItems: 50, maxLength: 40, pattern: STORE_ID_RE }),
    sortBy: c.enum(body, 'sortBy', SORT_OPTIONS),
  };
  c.done();
  return data;
}
