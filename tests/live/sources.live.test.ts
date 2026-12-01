/**
 * Tests sur les SOURCES RÉELLES (réseau). Désactivés par défaut : `npm run test:live`.
 * Ce sont les seuls tests qui valident la collecte réelle ; les autres utilisent des réponses enregistrées.
 */
import { OpenPricesCollector } from '../../src/collectors/open-prices/open-prices.collector';
import { parseQuery } from '../../src/domain/query';
import { classifyProduct } from '../../src/domain/matching';
import { NominatimLocator } from '../../src/locators/nominatim.locator';
import { createLogger } from '../../src/utils/logger';
import { probe } from '../../scripts/probe-sources';
import { leclercCollector } from '../../src/collectors/leclerc/leclerc.collector';
import { carrefourCollector } from '../../src/collectors/carrefour/carrefour.collector';
import { superUCollector } from '../../src/collectors/superu/superu.collector';
import { leclercProspectusCollector } from '../../src/collectors/leclerc/prospectus.collector';
import { advertisedUnitPrice } from '../../src/collectors/leclerc/prospectus.mapper';
import { normalizePrice } from '../../src/domain/pricing';

const live = process.env.LIVE_TESTS === 'true' ? describe : describe.skip;

live('sources réelles', () => {
  it('Nominatim trouve les magasins des trois enseignes autour de Clichy', async () => {
    const res = await new NominatimLocator().findStores(48.897, 2.325, 3, ['leclerc', 'carrefour', 'superu']);
    const chains = new Set(res.stores.map((s) => s.chain));
    expect(chains).toEqual(new Set(['leclerc', 'carrefour', 'superu']));
    expect(res.stores.map((s) => s.osm.id)).toContain(74471994);
  });

  it('Open Prices renvoie des prix réels, datés et vérifiables pour le Leclerc de Clichy', async () => {
    const query = parseQuery('steak haché');
    const found = await new OpenPricesCollector().search(
      { storeId: 'leclerc-w74471994', chain: 'leclerc', name: 'E.Leclerc Clichy', osm: { type: 'way', id: 74471994 }, catalogs: [] },
      query,
      { signal: new AbortController().signal, timeoutMs: 10_000, log: createLogger(), now: new Date(), memo: new Map() },
    );
    expect(found.length).toBeGreaterThan(0);
    for (const p of found) {
      expect(p.price).toBeGreaterThan(0);
      expect(p.source.url).toMatch(/^https:\/\/prices\.openfoodfacts\.org\/prices\/\d+$/);
      expect(p.source.observedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(found.some((p) => classifyProduct(query, p).level === 'EQUIVALENT')).toBe(true);
  });

  it('prospectus E.Leclerc : prix réels, valides aujourd’hui et cohérents avec le prix au kg du catalogue (Sainte-Eulalie)', async () => {
    const store = { storeId: 'leclerc-n13637594948', chain: 'leclerc' as const, name: 'E.Leclerc', osm: { type: 'node' as const, id: 13637594948 }, website: 'https://www.e.leclerc/mag/e-leclerc-sainte-eulalie', catalogs: [] };
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const found = (
      await Promise.all(
        ['beurre', 'lait', 'farine', 'pâtes', 'café', 'jambon'].map((q) =>
          leclercProspectusCollector.search(store, parseQuery(q), { signal: new AbortController().signal, timeoutMs: 15_000, log: createLogger(), now, memo: new Map() }),
        ),
      )
    ).flat();
    expect(found.length).toBeGreaterThan(0);
    let checked = 0;
    for (const p of found) {
      expect(p.price).toBeGreaterThan(0);
      // Les produits à la coupe n'ont pas de code-barres : l'identifiant du catalogue le remplace.
      expect(p.productId).toBeTruthy();
      if (p.ean) expect(p.ean).toMatch(/^\d{8,14}$/);
      expect(p.source.url).toMatch(/^https:\/\/nos-catalogues-promos-v2\.e\.leclerc\/catalog\/[A-Z0-9]+\/0533$/);
      expect(p.source.validFrom! <= today && today <= p.source.validTo!).toBe(true);
      const advertised = p.description ? advertisedUnitPrice(p.description) : null;
      const shelf = p.promotions.find((x) => x.type === 'NEW_PRICE')?.promoPrice ?? p.price;
      if (advertised && advertised.measure !== 'unit' && p.quantity && p.unit === advertised.measure) {
        expect(Math.abs(normalizePrice(shelf, p.quantity, p.unit)!.value - advertised.value) / advertised.value).toBeLessThan(0.03);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it.each([leclercCollector, carrefourCollector, superUCollector])('$id reste inaccessible sans contournement (sinon : développer le collecteur)', async (collector) => {
    const results = await Promise.all(collector.probeUrls.map((u) => probe(u)));
    for (const r of results) expect(r.status).toBe(403);
  });
});
