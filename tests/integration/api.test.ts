import { clearAllCollections, buildEvent, startInMemoryDatabase, stopInMemoryDatabase } from '../helpers/setupTestDb';
import { fixture, hangingResponse, jsonResponse, mockFetch } from '../helpers/fixtures';
import { connectToDatabase } from '../../src/config/db';
import { setStoreLocator } from '../../src/locators';
import { placeToStore } from '../../src/locators/nominatim.locator';
import { DiscoveredStore, StoreLocator } from '../../src/locators/types';
import { ChainId } from '../../src/domain/constants';
import { haversineKm } from '../../src/domain/geo';
import { clearProspectusCache } from '../../src/collectors/leclerc/prospectus.collector';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { handler as health } from '../../src/handlers/health/get';
import { handler as searchStores } from '../../src/handlers/stores/search';
import { handler as getStore } from '../../src/handlers/stores/getById';
import { handler as compare } from '../../src/handlers/products/compare';
import { handler as listSources } from '../../src/handlers/sources/list';
import { handler as getPrefs } from '../../src/handlers/preferences/get';
import { handler as updatePrefs } from '../../src/handlers/preferences/update';
import { handler as openapi } from '../../src/handlers/docs/openapi';

const json = (res: { body?: string }) => JSON.parse(res.body as string);

/** Localisateur alimenté par les réponses Nominatim réelles enregistrées autour de Clichy. */
class FixtureLocator implements StoreLocator {
  readonly id = 'fixture';
  calls = 0;
  fail = false;
  async findStores(lat: number, lon: number, radiusKm: number, chains: ChainId[]) {
    this.calls++;
    if (this.fail) throw new Error('Nominatim indisponible');
    const zone = lat < 47 ? 'sainte-eulalie' : 'clichy';
    const stores = chains
      .flatMap((c) => (zone === 'clichy' || c === 'leclerc' ? fixture(`nominatim/${c}-${zone}.json`) : []).map((p: any) => placeToStore(p, c)))
      .filter((s: DiscoveredStore | null): s is DiscoveredStore => !!s && haversineKm(lat, lon, s.latitude, s.longitude) <= radiusKm);
    return { stores, truncated: false, source: 'OpenStreetMap (Nominatim)' };
  }
}

const locator = new FixtureLocator();
const AREA = { latitude: '48.897', longitude: '2.325', radiusKm: '3' };
const LECLERC = 'leclerc-w74471994';
const CARREFOUR_MARKET = 'carrefour-n6738523599';
const SUPER_U = 'superu-n12158256751';

const PRICES: Record<string, string> = {
  '74471994': 'open-prices/prices-leclerc-clichy-steak-hache.json',
  '6738523599': 'open-prices/prices-carrefour-market-paris-steak-hache.json',
  '12158256751': 'open-prices/prices-superu-paris-steak-hache.json',
};

/**
 * Open Prices simulé ; tout magasin non listé ne répond jamais (délai dépassé). Les sites E.Leclerc répondent 404 :
 * ces scénarios portent sur Open Prices (les prospectus ont leur propre scénario plus bas).
 */
function mockOpenPrices() {
  return mockFetch((url, init) => {
    if (url.hostname.endsWith('e.leclerc')) return new Response('not found', { status: 404 });
    if (url.pathname.endsWith('/products')) return jsonResponse(fixture('open-prices/products-steak-hache.json'));
    const file = PRICES[url.searchParams.get('location_osm_id')!];
    return file ? jsonResponse(fixture(file)) : hangingResponse(init);
  });
}

beforeAll(async () => {
  await startInMemoryDatabase();
  process.env.COLLECTOR_TIMEOUT_MS = '600';
  await connectToDatabase();
  const { StoreModel } = await import('../../src/models/store.model');
  await StoreModel.init();
  setStoreLocator(locator);
});

afterEach(async () => {
  jest.restoreAllMocks();
  clearProspectusCache();
  locator.calls = 0;
  locator.fail = false;
  await clearAllCollections();
});

afterAll(async () => {
  setStoreLocator(null);
  await stopInMemoryDatabase();
});

describe('santé, documentation, sécurité', () => {
  it('GET /v1/health sans authentification, avec identifiant de corrélation', async () => {
    const res = await health(buildEvent({ userId: null, headers: { 'x-correlation-id': 'test-correlation-1' } }));
    expect(res.statusCode).toBe(200);
    expect(json(res).status).toBe('ok');
    expect(res.headers!['x-correlation-id']).toBe('test-correlation-1');
  });

  it('refuse les appels non authentifiés', async () => {
    for (const fn of [searchStores, compare, getPrefs, listSources]) {
      const res = await fn(buildEvent({ userId: null, queryStringParameters: AREA }));
      expect(res.statusCode).toBe(401);
    }
    const bad = await getPrefs(buildEvent({ userId: null, headers: { authorization: 'Bearer abc' } }));
    expect(bad.statusCode).toBe(401);
  });

  it("refuse l'en-tête de développement hors dev", async () => {
    process.env.ALLOW_DEV_USER_HEADER = 'false';
    try {
      expect((await getPrefs(buildEvent())).statusCode).toBe(401);
    } finally {
      process.env.ALLOW_DEV_USER_HEADER = 'true';
    }
  });

  it('rejette un JSON invalide', async () => {
    const res = await compare({ ...buildEvent(), body: '{oops' } as any);
    expect(res.statusCode).toBe(400);
  });

  it('expose la documentation OpenAPI', async () => {
    const res = await openapi(buildEvent({ userId: null }));
    const spec = json(res);
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths)).toEqual(expect.arrayContaining(['/v1/health', '/v1/stores', '/v1/stores/{storeId}', '/v1/products/compare', '/v1/sources', '/v1/preferences']));
  });

  it('liste les sources et leur disponibilité', async () => {
    const { sources } = json(await listSources(buildEvent()));
    expect(sources.map((s: any) => [s.collector, s.status])).toEqual([
      ['open-prices', 'AVAILABLE'], ['leclerc-prospectus', 'AVAILABLE'], ['leclerc-drive', 'UNAVAILABLE'], ['carrefour-drive', 'UNAVAILABLE'], ['superu-drive', 'UNAVAILABLE'],
    ]);
  });
});

describe('GET /v1/stores', () => {
  it('trouve les magasins du rayon, triés par distance, avec leurs catalogues', async () => {
    const res = await searchStores(buildEvent({ queryStringParameters: AREA }));
    expect(res.statusCode).toBe(200);
    const body = json(res);
    expect(body.fromCache).toBe(false);
    const ids = body.stores.map((s: any) => s.storeId);
    expect(ids).toEqual(expect.arrayContaining([LECLERC, CARREFOUR_MARKET, SUPER_U]));
    const distances = body.stores.map((s: any) => s.distanceKm);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(Math.max(...distances)).toBeLessThanOrEqual(3);
    const leclerc = body.stores.find((s: any) => s.storeId === LECLERC);
    expect(leclerc).toMatchObject({ chain: 'leclerc', chainLabel: 'E.Leclerc', priceLookupAvailable: true, osm: { type: 'way', id: 74471994 } });
    expect(leclerc.catalogs.map((c: any) => [c.collector, c.status, c.mapping])).toEqual([
      ['open-prices', 'AVAILABLE', 'EXACT'],
      ['leclerc-prospectus', expect.stringMatching(/AVAILABLE|UNAVAILABLE/), expect.stringMatching(/INFERRED|UNRESOLVED/)],
      ['leclerc-drive', 'UNAVAILABLE', expect.stringMatching(/INFERRED|UNRESOLVED/)],
    ]);
  });

  it('réutilise la zone déjà explorée (cache MongoDB)', async () => {
    await searchStores(buildEvent({ queryStringParameters: AREA }));
    const again = json(await searchStores(buildEvent({ queryStringParameters: { ...AREA, latitude: '48.8972' } })));
    expect(locator.calls).toBe(1);
    expect(again.fromCache).toBe(true);
    const onlyLeclerc = json(await searchStores(buildEvent({ queryStringParameters: { ...AREA, chains: 'leclerc' } })));
    expect(locator.calls).toBe(1);
    expect(onlyLeclerc.stores.every((s: any) => s.chain === 'leclerc')).toBe(true);
  });

  it('valide les paramètres', async () => {
    const res = await searchStores(buildEvent({ queryStringParameters: { latitude: '200', longitude: 'x', chains: 'lidl' } }));
    expect(res.statusCode).toBe(400);
    expect(Object.keys(json(res).details)).toEqual(['latitude', 'longitude', 'chains']);
  });

  it('répond 503 si OpenStreetMap est indisponible et que rien n’est connu', async () => {
    locator.fail = true;
    const res = await searchStores(buildEvent({ queryStringParameters: AREA }));
    expect(res.statusCode).toBe(503);
  });

  it('GET /v1/stores/{storeId}', async () => {
    await searchStores(buildEvent({ queryStringParameters: AREA }));
    expect(json(await getStore(buildEvent({ pathParameters: { storeId: SUPER_U } }))).name).toBe('Super U');
    expect((await getStore(buildEvent({ pathParameters: { storeId: 'superu-n1' } }))).statusCode).toBe(404);
    expect((await getStore(buildEvent({ pathParameters: { storeId: '../etc' } }))).statusCode).toBe(400);
  });
});

describe('POST /v1/products/compare', () => {
  beforeEach(async () => {
    await searchStores(buildEvent({ queryStringParameters: AREA }));
  });

  const body = (extra: Record<string, unknown> = {}) => ({ query: 'steak haché 5%', storeIds: [LECLERC, CARREFOUR_MARKET, SUPER_U], sortBy: 'PRICE_PER_KG', ...extra });

  it('compare, normalise, classe et explique le moins cher', async () => {
    mockOpenPrices();
    const res = await compare(buildEvent({ body: body() }));
    expect(res.statusCode).toBe(200);
    const r = json(res);

    expect(r.searchId).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.query).toMatchObject({ raw: 'steak haché 5%', category: { id: 'boeuf-hache' }, attributes: { fatPercentage: 5 }, interpretedBy: 'RULES' });
    expect(r.sortBy).toBe('NORMALIZED_PRICE');
    expect(r.stores.map((s: any) => s.storeId)).toEqual([LECLERC, CARREFOUR_MARKET, SUPER_U]);

    const status = r.sources.map((s: any) => `${s.storeId}/${s.collector}=${s.status}`);
    expect(status).toEqual(expect.arrayContaining([
      `${LECLERC}/open-prices=OK`, `${CARREFOUR_MARKET}/open-prices=OK`, `${SUPER_U}/open-prices=EMPTY`,
      `${LECLERC}/leclerc-drive=UNAVAILABLE`, `${CARREFOUR_MARKET}/carrefour-drive=UNAVAILABLE`, `${SUPER_U}/superu-drive=UNAVAILABLE`,
    ]));
    expect(r.partial).toBe(true);
    expect(r.errors.filter((e: any) => e.collector !== 'leclerc-prospectus').every((e: any) => e.code === 'UNAVAILABLE')).toBe(true);
    expect(r.sources.find((s: any) => s.storeId === LECLERC && s.collector === 'leclerc-prospectus').status).toBe('ERROR');

    expect(r.results.length).toBeGreaterThan(5);
    expect(r.results.map((x: any) => x.rank)).toEqual(r.results.map((_: any, i: number) => i + 1));
    expect(r.results.some((x: any) => x.match.level === 'NOT_COMPARABLE')).toBe(false);
    expect(r.summary.notComparableExcluded).toBeGreaterThan(0);
    for (const x of r.results) {
      expect(x.source.url).toMatch(/^https:\/\/prices\.openfoodfacts\.org\/prices\/\d+$/);
      expect(x.source.observedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(x.price.currency).toBe('EUR');
    }

    // Les équivalents précèdent les similaires et sont triés par prix au kg croissant.
    const levels = r.results.map((x: any) => x.match.level);
    expect(levels.indexOf('SIMILAR')).toBeGreaterThan(levels.lastIndexOf('EQUIVALENT'));
    const eqKg = r.results.filter((x: any) => x.match.level === 'EQUIVALENT' && x.price.normalized?.measure === 'PER_KG').map((x: any) => x.price.normalized.value);
    expect(eqKg).toEqual([...eqKg].sort((a, b) => a - b));

    // Vérification à la main sur les relevés : Leclerc Clichy 4,49 € les 250 g -> 17,96 €/kg, Carrefour Market 2,99 € « 5% MG ».
    const leclerc5 = r.results.find((x: any) => x.storeId === LECLERC && x.name === 'Steak haché pur bœuf 5%' && x.quantity === 250);
    expect(leclerc5.price).toMatchObject({ regular: 4.49, effective: 4.49, normalized: { value: 17.96, measure: 'PER_KG', label: 'EUR/kg' } });
    expect(leclerc5.match.level).toBe('EQUIVALENT');

    expect(r.cheapest).toMatchObject({ measure: 'PER_KG', criteria: { matchLevels: ['IDENTICAL', 'EQUIVALENT'], promotions: 'IMMEDIATE_ONLY' } });
    expect(r.cheapest.value).toBe(eqKg[0]);
    expect(r.results[0].resultId).toBe(r.cheapest.resultId);
    expect(r.cheapest.explanation).toContain('EUR/kg');
    expect(r.limitations.length).toBeGreaterThan(0);
  });

  it('inclut les non comparables sur demande', async () => {
    mockOpenPrices();
    const r = json(await compare(buildEvent({ body: body({ includeNotComparable: true }) })));
    const puree = r.results.find((x: any) => /purée/.test(x.name));
    expect(puree.match).toMatchObject({ level: 'NOT_COMPARABLE' });
    expect(r.results[r.results.length - 1].match.level).toBe('NOT_COMPARABLE');
  });

  it('sert le cache au second appel et force l’actualisation sur demande', async () => {
    const spy = mockOpenPrices();
    const openPricesCalls = () => spy.mock.calls.filter(([u]) => String(u).includes('prices.openfoodfacts.org')).length;
    const first = json(await compare(buildEvent({ body: body() })));
    const callsAfterFirst = openPricesCalls();
    const second = json(await compare(buildEvent({ body: body() })));
    expect(openPricesCalls()).toBe(callsAfterFirst);
    const op = (r: any) => r.sources.filter((s: any) => s.collector === 'open-prices');
    expect(op(second).every((s: any) => s.fromCache)).toBe(true);
    expect(second.results.map((x: any) => x.resultId)).toEqual(first.results.map((x: any) => x.resultId));
    expect(second.results[0].source.collectedAt).toBe(first.results[0].source.collectedAt);

    await compare(buildEvent({ body: body({ forceRefresh: true }) }));
    expect(openPricesCalls()).toBeGreaterThan(callsAfterFirst);
  });

  it("renvoie un résultat partiel quand un magasin ne répond pas", async () => {
    delete PRICES['6738523599'];
    try {
      mockOpenPrices();
      const started = Date.now();
      const r = json(await compare(buildEvent({ body: body() })));
      expect(Date.now() - started).toBeLessThan(5000);
      const carrefour = r.sources.find((s: any) => s.storeId === CARREFOUR_MARKET && s.collector === 'open-prices');
      expect(carrefour).toMatchObject({ status: 'TIMEOUT', resultCount: 0 });
      expect(r.errors).toEqual(expect.arrayContaining([expect.objectContaining({ storeId: CARREFOUR_MARKET, code: 'TIMEOUT' })]));
      expect(r.results.length).toBeGreaterThan(0);
      expect(r.results.every((x: any) => x.storeId === LECLERC)).toBe(true);
    } finally {
      PRICES['6738523599'] = 'open-prices/prices-carrefour-market-paris-steak-hache.json';
    }
  });

  it('continue si Open Prices renvoie une erreur', async () => {
    mockFetch(() => new Response('down', { status: 500 }));
    const res = await compare(buildEvent({ body: body() }));
    expect(res.statusCode).toBe(200);
    const r = json(res);
    expect(r.results).toEqual([]);
    expect(r.cheapest).toBeNull();
    expect(r.sources.filter((s: any) => s.collector === 'open-prices').every((s: any) => s.status === 'ERROR')).toBe(true);
  });

  it('signale les magasins inconnus et répond 404 si aucun n’est connu', async () => {
    mockOpenPrices();
    const r = json(await compare(buildEvent({ body: body({ storeIds: [LECLERC, 'carrefour-n1'] }) })));
    expect(r.errors).toEqual(expect.arrayContaining([expect.objectContaining({ storeId: 'carrefour-n1', code: 'UNKNOWN_STORE' })]));
    expect((await compare(buildEvent({ body: body({ storeIds: ['carrefour-n1'] }) }))).statusCode).toBe(404);
  });

  it('valide la requête', async () => {
    const res = await compare(buildEvent({ body: { query: '', storeIds: 'x' } }));
    expect(res.statusCode).toBe(400);
  });
});

describe('Leclerc Sainte-Eulalie — prospectus (réponses réelles enregistrées)', () => {
  const STE = 'leclerc-n13637594948';
  const AREA_STE = { latitude: '44.906', longitude: '-0.490', radiusKm: '2', chains: 'leclerc' };
  const metas: Record<string, any> = fixture('leclerc-prospectus/catalogs-meta-0533.json');
  const prods: Record<string, any[]> = fixture('leclerc-prospectus/products-0533.json');
  const page = readFileSync(join(__dirname, '..', 'fixtures', 'leclerc-prospectus', 'mag-sainte-eulalie.html'), 'utf8');
  const docs = new Map(Object.entries(metas).map(([code, m]) => [m.documentUid, prods[code] ?? []]));

  function mockLeclercSites() {
    return mockFetch((url) => {
      if (url.hostname === 'www.e.leclerc') return new Response(page, { status: 200 });
      if (url.hostname === 'prices.openfoodfacts.org') return jsonResponse(fixture('open-prices/prices-leclerc-sainte-eulalie-empty.json'));
      const doc = url.pathname.match(/^\/document\/([a-f0-9]+)\/products$/)?.[1];
      if (doc) return jsonResponse(docs.get(doc) ?? []);
      const code = url.pathname.match(/^\/([A-Z0-9]+)\/0533$/)?.[1];
      return code && metas[code] ? jsonResponse(metas[code]) : new Response('not found', { status: 404 });
    });
  }

  beforeEach(async () => {
    const found = json(await searchStores(buildEvent({ queryStringParameters: AREA_STE })));
    expect(found.stores.map((s: any) => s.storeId)).toEqual([STE]);
  });

  it('trouve le magasin et son catalogue prospectus déduit de la page e.leclerc', async () => {
    const store = json(await getStore(buildEvent({ pathParameters: { storeId: STE } })));
    expect(store.website).toBe('https://www.e.leclerc/mag/e-leclerc-sainte-eulalie');
    expect(store.catalogs.find((c: any) => c.collector === 'leclerc-prospectus')).toMatchObject({ status: 'AVAILABLE', mapping: 'INFERRED', merchantId: 'e-leclerc-sainte-eulalie' });
  });

  it('compare « beurre doux » avec les prix des prospectus, vérifiés au kilo et sourcés', async () => {
    mockLeclercSites();
    const res = await compare(buildEvent({ body: { query: 'beurre doux', storeIds: [STE] } }));
    expect(res.statusCode).toBe(200);
    const r = json(res);

    const prospectus = r.sources.find((s: any) => s.collector === 'leclerc-prospectus');
    expect(prospectus).toMatchObject({ status: 'OK', storeId: STE });
    expect(r.sources.find((s: any) => s.collector === 'open-prices').status).toBe('EMPTY');
    expect(r.sources.find((s: any) => s.collector === 'leclerc-drive').status).toBe('UNAVAILABLE');

    const butter = r.results.find((x: any) => x.name === 'Beurre moulé doux 82% Mat. Gr.');
    expect(butter).toMatchObject({
      collector: 'leclerc-prospectus',
      storeId: STE,
      match: { level: 'EQUIVALENT' },
      quantity: 225,
      unit: 'g',
      price: { regular: 2.89, effective: 2.89, currency: 'EUR', normalized: { value: 12.84, measure: 'PER_KG' } },
      source: { kind: 'MERCHANT_SITE', proofType: 'CATALOGUE', url: 'https://nos-catalogues-promos-v2.e.leclerc/catalog/26G125G/0533', validTo: '2026-12-05' },
    });
    // Promotion « par 2 » : exposée mais jamais appliquée au prix.
    expect(butter.promotions[0]).toMatchObject({ type: 'CONDITIONAL', applied: false, notAppliedReason: 'CONDITIONAL', condition: { minQuantity: 2 } });
    expect(r.results.every((x: any) => x.match.level !== 'NOT_COMPARABLE')).toBe(true);
    expect(r.cheapest).toMatchObject({ storeId: STE, measure: 'PER_KG', value: 12.84 });
    expect(r.limitations.join(' ')).toContain('prospectus');
  });

  it('applique une réduction immédiate valable à la date du catalogue', async () => {
    mockLeclercSites();
    const r = json(await compare(buildEvent({ body: { query: 'pâtes', storeIds: [STE] } })));
    const pasta = r.results.find((x: any) => /^PÂTES AUX OEUFS FRAIS/.test(x.name));
    expect(pasta.promotions[0]).toMatchObject({ type: 'NEW_PRICE', validFrom: expect.any(String), validTo: expect.any(String) });
    expect(pasta.price.regular).toBe(3.75);
    expect(pasta.quantity).toBe(1000);
    expect(pasta.price.effective).toBe(pasta.promotions[0].applied ? 2.47 : 3.75);
  });

  it("signale la source en erreur sans faire échouer la comparaison quand le site Leclerc répond 503", async () => {
    mockFetch((url) => (url.hostname === 'prices.openfoodfacts.org' ? jsonResponse(fixture('open-prices/prices-leclerc-sainte-eulalie-empty.json')) : new Response('down', { status: 503 })));
    const res = await compare(buildEvent({ body: { query: 'beurre doux', storeIds: [STE] } }));
    expect(res.statusCode).toBe(200);
    const r = json(res);
    expect(r.sources.find((s: any) => s.collector === 'leclerc-prospectus')).toMatchObject({ status: 'ERROR', message: 'HTTP 503' });
    expect(r.partial).toBe(true);
    expect(r.results).toEqual([]);
  });
});

describe('/v1/preferences', () => {
  it('valeurs par défaut, mise à jour partielle et validation', async () => {
    expect(json(await getPrefs(buildEvent()))).toEqual({ chains: ['leclerc', 'carrefour', 'superu'], radiusKm: 10, favoriteStoreIds: [], sortBy: 'NORMALIZED_PRICE' });
    const updated = json(await updatePrefs(buildEvent({ body: { radiusKm: 5, chains: ['leclerc'], favoriteStoreIds: [LECLERC] } })));
    expect(updated).toEqual({ chains: ['leclerc'], radiusKm: 5, favoriteStoreIds: [LECLERC], sortBy: 'NORMALIZED_PRICE' });
    expect(json(await getPrefs(buildEvent({ userId: 'other' }))).radiusKm).toBe(10);
    expect((await updatePrefs(buildEvent({ body: { radiusKm: 500 } }))).statusCode).toBe(400);
  });
});
