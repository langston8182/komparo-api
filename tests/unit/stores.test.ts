import { catalogLinksFor } from '../../src/collectors/registry';
import { carrefourCollector } from '../../src/collectors/carrefour/carrefour.collector';
import { leclercCollector } from '../../src/collectors/leclerc/leclerc.collector';
import { superUCollector } from '../../src/collectors/superu/superu.collector';
import { CollectorUnavailableError } from '../../src/collectors/types';
import { identifyChain } from '../../src/domain/chains';
import { bboxAround, haversineKm, searchAreaKey } from '../../src/domain/geo';
import { parseQuery } from '../../src/domain/query';
import { NominatimLocator, placeToStore } from '../../src/locators/nominatim.locator';
import { elementToStore } from '../../src/locators/overpass.locator';
import { storeIdOf } from '../../src/locators/types';
import { fixture, jsonResponse, mockFetch } from '../helpers/fixtures';

afterEach(() => jest.restoreAllMocks());

describe('géographie', () => {
  it('calcule les distances', () => {
    expect(haversineKm(48.8566, 2.3522, 45.764, 4.8357)).toBeCloseTo(391.5, 0);
    expect(haversineKm(1, 1, 1, 1)).toBe(0);
  });

  it('borne la zone et arrondit la clé de cache', () => {
    const b = bboxAround(48.9, 2.3, 10);
    expect(haversineKm(48.9, 2.3, b.north, 2.3)).toBeCloseTo(10, 1);
    expect(haversineKm(48.9, 2.3, 48.9, b.east)).toBeCloseTo(10, 0);
    expect(searchAreaKey(48.9012, 2.3049, 2.2)).toEqual({ key: '48.90:2.30:4', lat: 48.9, lon: 2.3, radiusKm: 4 });
    expect(searchAreaKey(48.9038, 2.3021, 2.9).key).toBe(searchAreaKey(48.9012, 2.3049, 2.2).key);
  });
});

describe('identification des enseignes', () => {
  it('par brand:wikidata puis par nom', () => {
    expect(identifyChain({ wikidata: 'Q1273376', name: 'Centre Commercial E.Leclerc' })).toBe('leclerc');
    expect(identifyChain({ wikidata: 'Q2689639', name: 'Carrefour Market' })).toBe('carrefour');
    expect(identifyChain({ wikidata: 'Q2529029', name: 'U Express' })).toBe('superu');
    expect(identifyChain({ wikidata: 'Q2529029', name: 'Station U' })).toBeNull();
    expect(identifyChain({ name: 'Carrefour City' })).toBe('carrefour');
    expect(identifyChain({ name: 'Intermarché', wikidata: 'Q3153200' })).toBeNull();
  });
});

describe('Nominatim (réponses réelles enregistrées)', () => {
  it('extrait les magasins alimentaires de l’enseigne', () => {
    const stores = fixture('nominatim/carrefour-clichy.json').map((p: any) => placeToStore(p, 'carrefour')).filter(Boolean);
    expect(stores.length).toBeGreaterThanOrEqual(5);
    const market = stores.find((s: any) => s.osm.id === 6738523599);
    expect(market).toMatchObject({ chain: 'carrefour', name: 'Carrefour Market', format: 'MARKET', osm: { type: 'node' } });
    expect(storeIdOf('carrefour', market.osm)).toBe('carrefour-n6738523599');
    expect(fixture('nominatim/leclerc-clichy.json').map((p: any) => placeToStore(p, 'carrefour')).filter(Boolean)).toEqual([]);
  });

  it('respecte le rayon, limite le débit et signale une liste tronquée', async () => {
    const files: Record<string, string> = { 'Leclerc supermarket': 'leclerc', 'Carrefour supermarket': 'carrefour' };
    const spy = mockFetch((url) => jsonResponse(fixture(`nominatim/${files[url.searchParams.get('q')!]}-clichy.json`)));
    const res = await new NominatimLocator(10).findStores(48.9045, 2.3200, 1.2, ['leclerc', 'carrefour']);
    expect(spy).toHaveBeenCalledTimes(2);
    const first = new URL(String(spy.mock.calls[0][0]));
    expect(first.searchParams.get('bounded')).toBe('1');
    expect(first.searchParams.get('extratags')).toBe('1');
    expect(res.truncated).toBe(false);
    expect(res.stores.every((s) => haversineKm(48.9045, 2.32, s.latitude, s.longitude) <= 1.2)).toBe(true);
    expect(res.stores.map((s) => s.osm.id)).toContain(74471994);
  });
});

describe('Overpass', () => {
  it('convertit un élément OSM', () => {
    const s = elementToStore({ type: 'node', id: 301771095, lat: 44.89, lon: -0.66, tags: { name: 'Super U', 'brand:wikidata': 'Q2529029', website: 'https://www.magasins-u.com/magasin/superu-eysines.m95524', 'addr:city': 'Eysines' } }, ['superu']);
    expect(s).toMatchObject({ chain: 'superu', format: 'SUPER', address: { city: 'Eysines' } });
    expect(elementToStore({ type: 'node', id: 1, lat: 1, lon: 1, tags: { name: 'Super U' } }, ['leclerc'])).toBeNull();
  });
});

describe('catalogues des enseignes', () => {
  const identity = (chain: any, website: string | null) => ({ chain, name: 'x', osm: { type: 'node' as const, id: 1 }, website });

  it('déduit les identifiants marchands des URL OSM sans les présenter comme vérifiés', () => {
    expect(superUCollector.catalogFor(identity('superu', 'https://www.magasins-u.com/magasin/superu-eysines.m95524'))).toMatchObject({ merchantId: 'm95524', mapping: 'INFERRED', status: 'UNAVAILABLE' });
    expect(carrefourCollector.catalogFor(identity('carrefour', 'https://www.carrefour.fr/magasin/market-bordeaux-grands-hommes'))).toMatchObject({ merchantId: 'market-bordeaux-grands-hommes', mapping: 'INFERRED' });
    expect(leclercCollector.catalogFor(identity('leclerc', 'https://www.e.leclerc/mag/e-leclerc-bruges-jean-pommies'))).toMatchObject({ merchantId: null, mapping: 'UNRESOLVED' });
    expect(leclercCollector.catalogFor(identity('carrefour', null))).toBeNull();
  });

  it('associe Open Prices et le Drive de l’enseigne à chaque magasin', () => {
    const links = catalogLinksFor(identity('superu', null));
    expect(links.map((l) => [l.collector, l.status])).toEqual([['open-prices', 'AVAILABLE'], ['superu-drive', 'UNAVAILABLE']]);
  });

  it('signale l’indisponibilité au lieu de simuler des prix', async () => {
    const spy = jest.spyOn(globalThis, 'fetch');
    for (const c of [leclercCollector, carrefourCollector, superUCollector]) {
      expect(c.availability()).toMatchObject({ status: 'UNAVAILABLE', testedAt: '2026-11-30' });
      await expect(c.search({} as any, parseQuery('lait'))).rejects.toBeInstanceOf(CollectorUnavailableError);
    }
    expect(spy).not.toHaveBeenCalled();
  });
});
