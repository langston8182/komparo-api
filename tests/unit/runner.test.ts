import { ResultCache, runCollectors } from '../../src/collectors/runner';
import { CollectorUnavailableError, ProductCollector } from '../../src/collectors/types';
import { parseQuery } from '../../src/domain/query';
import { NormalizedProduct, StoreRef } from '../../src/domain/types';
import { HttpRequestError } from '../../src/utils/http';
import { createLogger } from '../../src/utils/logger';

const log = createLogger();
process.env.LOG_LEVEL = 'error';

const store = (id: string, unavailable = false): StoreRef => ({
  storeId: id,
  chain: 'leclerc',
  name: id,
  osm: { type: 'node', id: 1 },
  catalogs: unavailable ? [{ collector: 'open-prices', status: 'UNAVAILABLE', mapping: 'UNRESOLVED', merchantId: null, url: null, reason: 'fermé' }] : [],
});

const product = (storeId: string, productId = 'p1'): NormalizedProduct => ({
  collector: 'open-prices', storeId, productId, ean: null, name: 'Steak haché 5%', brand: null, description: null, category: null,
  quantity: 250, unit: 'g', packCount: null, packaging: null, price: 4, currency: 'EUR', pricedBy: 'PACKAGE', promotions: [],
  availability: 'UNKNOWN', productUrl: null, imageUrl: null,
  source: { name: 't', kind: 'CROWDSOURCED', url: null, observedAt: null, reference: 'r' }, collectedAt: 'now',
});

function collector(behaviour: (s: StoreRef, signal: AbortSignal) => Promise<NormalizedProduct[]>): ProductCollector {
  return {
    id: 'open-prices', label: 'test', kind: 'CROWDSOURCED', chains: 'all',
    availability: () => ({ status: 'AVAILABLE', reason: null, testedAt: null }),
    catalogFor: () => null,
    search: (s, _q, ctx) => behaviour(s, ctx.signal),
  };
}

const query = parseQuery('steak haché 5%');
const opts = { timeoutMs: 200, deadlineMs: 2000, forceRefresh: false, cache: null, log };

describe('exécution parallèle des collecteurs', () => {
  it('exécute les magasins en parallèle', async () => {
    const c = collector(async (s) => {
      await new Promise((r) => setTimeout(r, 100));
      return [product(s.storeId)];
    });
    const started = Date.now();
    const out = await runCollectors([1, 2, 3, 4].map((i) => ({ store: store(`s${i}`), collector: c })), query, opts);
    expect(Date.now() - started).toBeLessThan(300);
    expect(out.products).toHaveLength(4);
    expect(out.reports.every((r) => r.status === 'OK' && r.resultCount === 1)).toBe(true);
  });

  it("isole les échecs : délai, erreur, indisponibilité -> résultat partiel", async () => {
    const c = collector(async (s, signal) => {
      if (s.storeId === 'slow') return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
      if (s.storeId === 'broken') throw new HttpRequestError('HTTP 500', 500, true);
      if (s.storeId === 'blocked') throw new CollectorUnavailableError('bloqué');
      if (s.storeId === 'empty') return [];
      return [product(s.storeId)];
    });
    const out = await runCollectors(['ok', 'slow', 'broken', 'blocked', 'empty', 'closed'].map((id) => ({ store: store(id, id === 'closed'), collector: c })), query, opts);
    const status = Object.fromEntries(out.reports.map((r) => [r.storeId, r.status]));
    expect(status).toEqual({ ok: 'OK', slow: 'TIMEOUT', broken: 'ERROR', blocked: 'UNAVAILABLE', empty: 'EMPTY', closed: 'UNAVAILABLE' });
    expect(out.products.map((p) => p.storeId)).toEqual(['ok']);
    expect(out.reports.find((r) => r.storeId === 'broken')!.message).toBe('HTTP 500');
    expect(out.reports.find((r) => r.storeId === 'closed')!.message).toBe('fermé');
  });

  it("ne divulgue pas le message d'une erreur interne", async () => {
    const c = collector(async () => {
      throw new Error('secret stack');
    });
    const out = await runCollectors([{ store: store('a'), collector: c }], query, opts);
    expect(out.reports[0]).toMatchObject({ status: 'ERROR', message: 'Erreur interne du collecteur' });
  });

  it("n'interroge pas une source indisponible", async () => {
    const search = jest.fn();
    const blocked: ProductCollector = { ...collector(search), availability: () => ({ status: 'UNAVAILABLE', reason: 'DataDome', testedAt: '2026-11-30' }) };
    const out = await runCollectors([{ store: store('a'), collector: blocked }], query, opts);
    expect(search).not.toHaveBeenCalled();
    expect(out.reports[0]).toMatchObject({ status: 'UNAVAILABLE', message: 'DataDome' });
  });

  describe('cache', () => {
    const memory = (): ResultCache & { store: Map<string, any> } => {
      const m = new Map<string, any>();
      return {
        store: m,
        get: async (c, s) => m.get(`${c}|${s}`) ?? null,
        set: async (c, s, _q, products, collectedAt) => void m.set(`${c}|${s}`, { products, collectedAt }),
      };
    };

    it('réutilise le résultat du même magasin et permet une actualisation forcée', async () => {
      const cache = memory();
      const search = jest.fn(async (s: StoreRef) => [product(s.storeId)]);
      const c = collector(search);
      const tasks = [{ store: store('a'), collector: c }];
      const first = await runCollectors(tasks, query, { ...opts, cache });
      const second = await runCollectors(tasks, query, { ...opts, cache });
      const forced = await runCollectors(tasks, query, { ...opts, cache, forceRefresh: true });
      expect(search).toHaveBeenCalledTimes(2);
      expect(first.reports[0].fromCache).toBe(false);
      expect(second.reports[0]).toMatchObject({ fromCache: true, status: 'OK', collectedAt: first.reports[0].collectedAt });
      expect(forced.reports[0].fromCache).toBe(false);
    });

    it("ne met pas en cache les échecs et survit à une panne du cache", async () => {
      const cache = memory();
      const failing = collector(async () => {
        throw new HttpRequestError('HTTP 502', 502, true);
      });
      await runCollectors([{ store: store('a'), collector: failing }], query, { ...opts, cache });
      expect(cache.store.size).toBe(0);
      const brokenCache: ResultCache = { get: async () => { throw new Error('db down'); }, set: async () => { throw new Error('db down'); } };
      const out = await runCollectors([{ store: store('a'), collector: collector(async (s) => [product(s.storeId)]) }], query, { ...opts, cache: brokenCache });
      expect(out.reports[0].status).toBe('OK');
    });
  });
});
