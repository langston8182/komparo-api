import { ChainId } from '../../domain/constants';
import { CatalogLink, NormalizedProduct, ParsedQuery, StoreRef } from '../../domain/types';
import { classifyProduct } from '../../domain/matching';
import { fetchJson, fetchText } from '../../utils/http';
import { CollectorAvailability, CollectorContext, CollectorUnavailableError, ProductCollector, StoreIdentity } from '../types';
import { dedupeByProduct, PROSPECTUS_WEB, toNormalizedProduct } from './prospectus.mapper';
import { ProspectusMeta, ProspectusProduct } from './prospectus.types';

const API = 'https://nos-catalogues-promos-v2-api.e.leclerc';
/** Seules les pages magasin e.leclerc sont lues : l'URL vient d'OpenStreetMap, donc d'une saisie non maîtrisée. */
const STORE_PAGE_RE = /^https:\/\/www\.e\.leclerc\/mag\/([a-z0-9-]+)\/?$/;
const HYPERMARKET_ACTIVITY = /^101-/;
const STORE_CODE_TTL_MS = 12 * 3_600_000;
const CATALOG_TTL_MS = 30 * 60_000;
const MAX_CATALOGS = 20;

/**
 * Comme dans le navigateur, l'API des catalogues attend le `Referer` du site des catalogues. Le collecteur
 * s'identifie en revanche honnêtement (User-Agent `komparo-api`, contact) et ne se fait jamais passer pour un navigateur.
 */
const HEADERS = { Referer: `${PROSPECTUS_WEB}/` };

interface StorePage {
  code: string;
  catalogCodes: string[];
}

interface LoadedCatalog {
  meta: Pick<ProspectusMeta, 'code' | 'start_date' | 'end_date'>;
  products: NormalizedProduct[];
}

const storePages = new Map<string, { at: number; value: Promise<StorePage> }>();
const catalogs = new Map<string, { at: number; value: Promise<LoadedCatalog | null> }>();

/** Réinitialise les caches mémoire (tests). */
export function clearProspectusCache(): void {
  storePages.clear();
  catalogs.clear();
}

function memoized<T>(cache: Map<string, { at: number; value: Promise<T> }>, key: string, ttlMs: number, now: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && now - hit.at < ttlMs) return hit.value;
  const value = load();
  cache.set(key, { at: now, value });
  // Un échec (réseau, annulation) ne doit pas rester en cache.
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key);
  });
  return value;
}

/** Code du magasin (`0533`) et catalogues publiés, lus sur la page officielle du magasin. */
export function parseStorePage(html: string): StorePage | null {
  const found = [...html.matchAll(/nos-catalogues-promos-v2\.e\.leclerc\/catalog\/([A-Z0-9]{5,10})\/(\d{3,5})/g)];
  if (!found.length) return null;
  const counts = new Map<string, number>();
  for (const m of found) counts.set(m[2], (counts.get(m[2]) ?? 0) + 1);
  const code = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { code, catalogCodes: [...new Set(found.filter((m) => m[2] === code).map((m) => m[1]))] };
}

/**
 * Prospectus E.Leclerc du magasin (catalogues promotionnels publiés par E.Leclerc). Ils ne couvrent que les produits
 * mis en avant ou en promotion, renouvelés tous les quinze jours environ : ce n'est pas l'intégralité du rayon.
 */
export class LeclercProspectusCollector implements ProductCollector {
  readonly id = 'leclerc-prospectus' as const;
  readonly label = 'Prospectus E.Leclerc';
  readonly kind = 'MERCHANT_SITE' as const;
  readonly chains: ChainId[] = ['leclerc'];

  availability(): CollectorAvailability {
    return { status: 'AVAILABLE', reason: 'Produits des catalogues en cours uniquement (promotions et mises en avant)', testedAt: '2026-12-01' };
  }

  catalogFor(store: StoreIdentity): CatalogLink | null {
    if (store.chain !== 'leclerc') return null;
    const slug = store.website?.match(STORE_PAGE_RE)?.[1];
    if (!slug) {
      return {
        collector: this.id, status: 'UNAVAILABLE', mapping: 'UNRESOLVED', merchantId: null, url: null,
        reason: "Page magasin e.leclerc non référencée dans OpenStreetMap : catalogue introuvable",
      };
    }
    return {
      collector: this.id, status: 'AVAILABLE', mapping: 'INFERRED', merchantId: slug, url: store.website ?? null,
      reason: 'Catalogue déduit de la page magasin e.leclerc (tag OSM website) ; promotions et mises en avant uniquement',
    };
  }

  async search(store: StoreRef, query: ParsedQuery, ctx: CollectorContext): Promise<NormalizedProduct[]> {
    const website = store.website ?? store.catalogs.find((c) => c.collector === this.id)?.url ?? null;
    if (!website || !STORE_PAGE_RE.test(website)) {
      throw new CollectorUnavailableError("Page magasin e.leclerc non référencée dans OpenStreetMap : catalogue introuvable");
    }
    const now = ctx.now.getTime();
    const opts = { timeoutMs: ctx.timeoutMs, retries: 1, signal: ctx.signal, headers: HEADERS };

    const page = await memoized(storePages, website, STORE_CODE_TTL_MS, now, async () => {
      const parsed = parseStorePage(await fetchText(website, { ...opts, headers: undefined }));
      if (!parsed) throw new Error('Page magasin e.leclerc sans catalogue : structure inattendue');
      return parsed;
    });

    const today = ctx.now.toISOString().slice(0, 10);
    const loaded = await Promise.all(
      page.catalogCodes.slice(0, MAX_CATALOGS).map((code) =>
        memoized(catalogs, `${code}/${page.code}`, CATALOG_TTL_MS, now, async (): Promise<LoadedCatalog | null> => {
          const meta = await fetchJson<ProspectusMeta>(`${API}/${code}/${page.code}`, opts);
          // L'indicateur is_food seul est peu fiable (des catalogues de bijoux le portent) : on exige aussi un format hypermarché.
          if (!meta.is_food || !meta.activities?.some((a) => HYPERMARKET_ACTIVITY.test(a)) || !meta.documentUid) return null;
          const raw = await fetchJson<ProspectusProduct[]>(`${API}/document/${meta.documentUid}/products`, opts);
          const collectedAt = new Date().toISOString();
          const products = raw
            .map((p) => toNormalizedProduct(p, meta, page.code, store.storeId, collectedAt))
            .filter((p): p is NormalizedProduct => p !== null);
          return { meta, products };
        }),
      ),
    );

    ctx.log.debug('leclerc_prospectus.loaded', { storeCode: page.code, catalogs: loaded.filter(Boolean).length });
    const current = loaded.filter((c): c is LoadedCatalog => !!c && c.meta.start_date.slice(0, 10) <= today && today <= c.meta.end_date.slice(0, 10));
    return dedupeByProduct(current.flatMap((c) => c.products))
      .map((p) => ({ ...p, storeId: store.storeId }))
      .filter((p) => classifyProduct(query, p).level !== 'NOT_COMPARABLE');
  }
}

export const leclercProspectusCollector = new LeclercProspectusCollector();
