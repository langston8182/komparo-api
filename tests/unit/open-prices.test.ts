import { latestPerProduct, OpenPricesCollector } from '../../src/collectors/open-prices/open-prices.collector';
import { pricingOf, toNormalizedProduct } from '../../src/collectors/open-prices/open-prices.mapper';
import { OpenPricesPrice } from '../../src/collectors/open-prices/open-prices.types';
import { parseQuery } from '../../src/domain/query';
import { StoreRef } from '../../src/domain/types';
import { createLogger } from '../../src/utils/logger';
import { fixture, jsonResponse, mockFetch } from '../helpers/fixtures';

const leclercClichy = fixture('open-prices/prices-leclerc-clichy-steak-hache.json');
const discounted = fixture('open-prices/prices-leclerc-clichy-discounted.json');
const products = fixture('open-prices/products-steak-hache.json');

const store: StoreRef = {
  storeId: 'leclerc-w74471994',
  chain: 'leclerc',
  name: 'Centre Commercial E.Leclerc',
  osm: { type: 'way', id: 74471994 },
  catalogs: [],
};

const ctx = () => ({ signal: new AbortController().signal, timeoutMs: 5000, log: createLogger(), now: new Date('2026-11-30T12:00:00Z'), memo: new Map() });

afterEach(() => jest.restoreAllMocks());

describe('Open Prices — normalisation (réponses réelles)', () => {
  it('mappe un relevé vers le modèle commun sans rien inventer', () => {
    const item = leclercClichy.items.find((p: OpenPricesPrice) => p.id === 218723);
    const n = toNormalizedProduct(item, store.storeId, '2026-11-30T12:00:00.000Z')!;
    expect(n).toMatchObject({
      collector: 'open-prices',
      storeId: 'leclerc-w74471994',
      name: 'Steak haché pur bœuf 5%',
      price: 4.49,
      currency: 'EUR',
      quantity: 250,
      unit: 'g',
      pricedBy: 'PACKAGE',
      promotions: [],
      availability: 'UNKNOWN',
      description: null,
    });
    expect(n.source).toEqual({
      name: 'Open Prices (Open Food Facts)',
      kind: 'CROWDSOURCED',
      url: 'https://prices.openfoodfacts.org/prices/218723',
      observedAt: '2026-02-14',
      proofType: 'PRICE_TAG',
      reference: 'open-prices:price:218723',
    });
    expect(n.ean).toMatch(/^\d{13}$/);
    expect(n.productUrl).toBe(`https://world.openfoodfacts.org/product/${n.productId}`);
  });

  it('garde le relevé le plus récent par produit', () => {
    const list = latestPerProduct(leclercClichy.items, store.storeId, 'now');
    const codes = list.map((p) => p.productId);
    expect(new Set(codes).size).toBe(codes.length);
    const charal = list.find((p) => p.name === 'Steak haché Charal authentique')!;
    expect(charal.price).toBe(15.38);
    expect(charal.source.observedAt).toBe('2026-02-07');
  });

  it('représente les remises sans les appliquer arbitrairement', () => {
    const sale = discounted.items.find((p: OpenPricesPrice) => p.discount_type === 'SALE');
    expect(pricingOf(sale)).toEqual({
      price: sale.price_without_discount,
      promotions: [{ type: 'NEW_PRICE', label: 'Promotion', promoPrice: sale.price, observedOn: sale.date }],
    });
    const base = { ...sale, price: 2, price_without_discount: 3 };
    expect(pricingOf({ ...base, discount_type: 'LOYALTY_PROGRAM' }).promotions[0].type).toBe('LOYALTY');
    expect(pricingOf({ ...base, discount_type: 'QUANTITY' }).promotions[0]).toMatchObject({ type: 'CONDITIONAL', condition: { description: expect.any(String) } });
    expect(pricingOf({ ...base, price_without_discount: null })).toEqual({
      price: 2,
      promotions: [{ type: 'UNKNOWN', label: 'Prix constaté remisé, prix habituel inconnu', promoPrice: 2, observedOn: sale.date }],
    });
  });

  it('ignore les relevés sans produit identifié', () => {
    expect(toNormalizedProduct({ ...leclercClichy.items[0], type: 'CATEGORY', product: null }, 's', 'now')).toBeNull();
  });
});

describe('Open Prices — collecteur', () => {
  it('recherche les produits une fois puis les prix du magasin exact (identifiant OSM)', async () => {
    const calls: URL[] = [];
    mockFetch((url) => {
      calls.push(url);
      return jsonResponse(url.pathname.endsWith('/products') ? products : leclercClichy);
    });
    const collector = new OpenPricesCollector();
    const c = ctx();
    const query = parseQuery('steak haché 5%');
    const found = await collector.search(store, query, c);
    await collector.search({ ...store, storeId: 'leclerc-w1', osm: { type: 'way', id: 1 } }, query, c);

    const productCalls = calls.filter((u) => u.pathname.endsWith('/products'));
    const priceCalls = calls.filter((u) => u.pathname.endsWith('/prices'));
    expect(productCalls).toHaveLength(query.searchTerms.length);
    expect(priceCalls).toHaveLength(2);
    expect(priceCalls[0].searchParams.get('location_osm_id')).toBe('74471994');
    expect(priceCalls[0].searchParams.get('location_osm_type')).toBe('WAY');
    expect(priceCalls[0].searchParams.get('date__gte')).toBe('2025-11-30');
    expect(priceCalls[0].searchParams.get('product_code__in')!.split(',').length).toBeGreaterThan(5);
    expect(found.length).toBeGreaterThan(5);
    expect(found.every((p) => p.storeId === store.storeId)).toBe(true);
  });

  it("interroge directement par code-barres", async () => {
    const spy = mockFetch(() => jsonResponse({ items: [], page: 1, pages: 0, size: 100, total: 0 }));
    const found = await new OpenPricesCollector().search(store, parseQuery('3256224621522'), ctx());
    expect(found).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(new URL(String(spy.mock.calls[0][0])).searchParams.get('product_code__in')).toBe('3256224621522');
  });

  it('retente une fois une erreur 5xx puis échoue proprement', async () => {
    const spy = mockFetch(() => new Response('oops', { status: 503 }));
    await expect(new OpenPricesCollector().search(store, parseQuery('3256224621522'), ctx())).rejects.toMatchObject({ status: 503 });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('déclare une correspondance exacte magasin -> source', () => {
    expect(new OpenPricesCollector().catalogFor({ chain: 'leclerc', name: 'x', osm: { type: 'way', id: 74471994 }, website: null })).toEqual({
      collector: 'open-prices', status: 'AVAILABLE', mapping: 'EXACT', merchantId: 'WAY/74471994', url: null, reason: null,
    });
  });
});
