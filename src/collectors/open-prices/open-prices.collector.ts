import { config } from '../../config/env';
import { classifyProduct } from '../../domain/matching';
import { CatalogLink, NormalizedProduct, ParsedQuery, StoreRef } from '../../domain/types';
import { fetchJson } from '../../utils/http';
import { CollectorAvailability, CollectorContext, ProductCollector, StoreIdentity } from '../types';
import { toNormalizedProduct } from './open-prices.mapper';
import { OpenPricesPage, OpenPricesPrice, OpenPricesProduct } from './open-prices.types';

const API = 'https://prices.openfoodfacts.org/api/v1';
const MAX_CODES = 100;

/**
 * Prix participatifs Open Prices (Open Food Facts, licence ODbL), rattachés aux magasins par leur
 * identifiant OpenStreetMap : la correspondance magasin -> source est donc exacte. Chaque prix est
 * daté et renvoie vers sa page de vérification (preuve : ticket ou étiquette).
 */
export class OpenPricesCollector implements ProductCollector {
  readonly id = 'open-prices' as const;
  readonly label = 'Open Prices (Open Food Facts)';
  readonly kind = 'CROWDSOURCED' as const;
  readonly chains = 'all' as const;

  availability(): CollectorAvailability {
    return { status: 'AVAILABLE', reason: null, testedAt: '2026-11-30' };
  }

  catalogFor(store: StoreIdentity): CatalogLink {
    return {
      collector: this.id,
      status: 'AVAILABLE',
      mapping: 'EXACT',
      merchantId: `${store.osm.type.toUpperCase()}/${store.osm.id}`,
      url: null,
      reason: null,
    };
  }

  async search(store: StoreRef, query: ParsedQuery, ctx: CollectorContext): Promise<NormalizedProduct[]> {
    const codes = query.ean ? [query.ean] : await this.productCodes(query, ctx);
    if (!codes.length) return [];
    const since = new Date(ctx.now.getTime() - config.openPricesMaxAgeDays * 86_400_000).toISOString().slice(0, 10);
    const params = new URLSearchParams({
      product_code__in: codes.join(','),
      location_osm_id: String(store.osm.id),
      location_osm_type: store.osm.type.toUpperCase(),
      date__gte: since,
      order_by: '-date',
      size: '100',
    });
    const page = await fetchJson<OpenPricesPage<OpenPricesPrice>>(`${API}/prices?${params}`, {
      timeoutMs: ctx.timeoutMs,
      retries: 1,
      signal: ctx.signal,
    });
    return latestPerProduct(page.items, store.storeId, ctx.now.toISOString());
  }

  /** Codes-barres candidats, recherchés une seule fois par comparaison (partagés entre magasins). */
  private productCodes(query: ParsedQuery, ctx: CollectorContext): Promise<string[]> {
    const key = `open-prices:codes:${query.searchTerms.join('|')}`;
    let pending = ctx.memo.get(key) as Promise<string[]> | undefined;
    if (!pending) {
      pending = this.findProductCodes(query, ctx);
      ctx.memo.set(key, pending);
    }
    return pending;
  }

  private async findProductCodes(query: ParsedQuery, ctx: CollectorContext): Promise<string[]> {
    const pages = await Promise.all(
      query.searchTerms.map((term) => {
        const params = new URLSearchParams({ product_name__like: term, price_count__gte: '1', order_by: '-price_count', size: '100' });
        return fetchJson<OpenPricesPage<OpenPricesProduct>>(`${API}/products?${params}`, { timeoutMs: ctx.timeoutMs, retries: 1, signal: ctx.signal });
      }),
    );
    const byCode = new Map<string, { score: number; count: number }>();
    for (const product of pages.flatMap((p) => p.items)) {
      if (!product.code || !product.product_name || byCode.has(product.code)) continue;
      const match = classifyProduct(query, { name: product.product_name, brand: product.brands, ean: product.code });
      if (match.level === 'NOT_COMPARABLE') continue;
      byCode.set(product.code, { score: match.score, count: product.price_count ?? 0 });
    }
    return [...byCode.entries()]
      .sort(([, a], [, b]) => b.score - a.score || b.count - a.count)
      .slice(0, MAX_CODES)
      .map(([code]) => code);
  }
}

/** Les relevés sont triés du plus récent au plus ancien : on garde le plus récent par produit. */
export function latestPerProduct(items: OpenPricesPrice[], storeId: string, collectedAt: string): NormalizedProduct[] {
  const seen = new Set<string>();
  const out: NormalizedProduct[] = [];
  for (const item of items) {
    const product = toNormalizedProduct(item, storeId, collectedAt);
    if (!product || seen.has(product.productId)) continue;
    seen.add(product.productId);
    out.push(product);
  }
  return out;
}

export const openPricesCollector = new OpenPricesCollector();
