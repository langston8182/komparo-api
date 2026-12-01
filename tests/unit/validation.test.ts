import { cacheKey } from '../../src/services/search-cache';
import { parseQuery } from '../../src/domain/query';
import { canonicalSort } from '../../src/domain/constants';
import { validateCompare, validatePreferences, validateStoreSearch } from '../../src/validators/komparo.validators';

describe('validation', () => {
  it('paramètres de recherche de magasins', () => {
    expect(validateStoreSearch({ latitude: '45.1', longitude: '-0.5', radiusKm: '15', chains: 'leclerc, superu' })).toEqual({
      latitude: 45.1, longitude: -0.5, radiusKm: 15, chains: ['leclerc', 'superu'],
    });
    expect(validateStoreSearch({ latitude: '45', longitude: '1' })).toMatchObject({ radiusKm: 10, chains: ['leclerc', 'carrefour', 'superu'] });
    expect(() => validateStoreSearch({ latitude: 'abc', longitude: '1' })).toThrow('Données invalides');
    expect(() => validateStoreSearch({ latitude: '45', longitude: '1', radiusKm: '100' })).toThrow();
    expect(() => validateStoreSearch({ latitude: '45', longitude: '1', chains: 'lidl' })).toThrow();
  });

  it('requête de comparaison', () => {
    expect(validateCompare({ query: ' steak haché 5% ', storeIds: ['leclerc-w74471994', 'leclerc-w74471994'] })).toEqual({
      query: 'steak haché 5%', storeIds: ['leclerc-w74471994'], sortBy: 'NORMALIZED_PRICE', forceRefresh: false, includeNotComparable: false,
    });
    try {
      validateCompare({ query: 'x', storeIds: ['DROP TABLE'], sortBy: 'CHEAP' });
      fail('devrait échouer');
    } catch (err: any) {
      expect(err.statusCode).toBe(400);
      expect(Object.keys(err.details)).toEqual(['query', 'storeIds', 'sortBy']);
    }
    expect(() => validateCompare({ query: 'lait', storeIds: Array.from({ length: 11 }, (_, i) => `leclerc-n${i}`) })).toThrow();
  });

  it('préférences (mise à jour partielle)', () => {
    expect(validatePreferences({ radiusKm: 5 })).toEqual({ chains: undefined, radiusKm: 5, favoriteStoreIds: undefined, sortBy: undefined });
    expect(() => validatePreferences({ chains: ['auchan'] })).toThrow();
  });

  it('alias de tri', () => {
    expect(canonicalSort('PRICE_PER_KG')).toBe('NORMALIZED_PRICE');
    expect(canonicalSort('PACKAGE_PRICE')).toBe('PACKAGE_PRICE');
    expect(canonicalSort(undefined)).toBe('NORMALIZED_PRICE');
  });

  it('clé de cache dépendant du magasin exact et de la requête normalisée', () => {
    const a = cacheKey('open-prices', 'leclerc-w1', parseQuery('Steak  haché 5%'));
    expect(a).toBe(cacheKey('open-prices', 'leclerc-w1', parseQuery('steak haché 5%')));
    expect(a).not.toBe(cacheKey('open-prices', 'leclerc-w2', parseQuery('steak haché 5%')));
    expect(a).not.toBe(cacheKey('open-prices', 'leclerc-w1', parseQuery('steak haché 15%')));
  });
});
