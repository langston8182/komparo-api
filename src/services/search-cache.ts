import { createHash } from 'node:crypto';
import { config } from '../config/env';
import { CollectorId, NormalizedProduct, ParsedQuery } from '../domain/types';
import { CachedEntry, ResultCache } from '../collectors/runner';
import { SearchCacheModel } from '../models/search-cache.model';

export function cacheKey(collector: CollectorId, storeId: string, query: ParsedQuery): string {
  const q = query.ean ?? `${query.normalized}|${query.searchTerms.join(',')}`;
  return createHash('sha256').update(`${collector}|${storeId}|${q}`).digest('hex').slice(0, 40);
}

/** Cache MongoDB des résultats de collecte. TTL configurable (`SEARCH_CACHE_TTL_MINUTES`, 0 = désactivé). */
export const mongoResultCache: ResultCache = {
  async get(collector, storeId, query): Promise<CachedEntry | null> {
    if (config.searchCacheTtlMinutes === 0) return null;
    const doc: any = await SearchCacheModel.findOne({ key: cacheKey(collector, storeId, query), expiresAt: { $gt: new Date() } }).lean();
    return doc ? { products: doc.products as NormalizedProduct[], collectedAt: doc.collectedAt } : null;
  },
  async set(collector, storeId, query, products, collectedAt) {
    if (config.searchCacheTtlMinutes === 0) return;
    const expiresAt = new Date(collectedAt.getTime() + config.searchCacheTtlMinutes * 60_000);
    await SearchCacheModel.updateOne(
      { key: cacheKey(collector, storeId, query) },
      { $set: { collector, storeId, query: (query.ean ?? query.normalized).slice(0, 200), products, collectedAt, expiresAt } },
      { upsert: true },
    );
  },
};
