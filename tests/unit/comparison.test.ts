import { buildResult, qualityFlags } from '../../src/services/comparison';
import { parseQuery } from '../../src/domain/query';
import { NormalizedProduct } from '../../src/domain/types';

const now = new Date('2026-11-30T12:00:00Z');

const product = (over: Partial<NormalizedProduct> = {}): NormalizedProduct => ({
  collector: 'open-prices', storeId: 'leclerc-w74471994', productId: '3760150111861', ean: '3760150111861',
  name: 'Oeufs plein air', brand: null, description: null, category: null, quantity: 100, unit: 'unit', packCount: 100,
  packaging: '100 pcs', price: 3.64, currency: 'EUR', pricedBy: 'PACKAGE', promotions: [], availability: 'UNKNOWN',
  productUrl: null, imageUrl: null,
  source: { name: 'Open Prices', kind: 'CROWDSOURCED', url: 'https://prices.openfoodfacts.org/prices/205002', observedAt: '2026-11-20', reference: 'r' },
  collectedAt: now.toISOString(), ...over,
});

describe('construction des résultats', () => {
  it('signale une quantité source invraisemblable sans la corriger (cas réel : « 100 pcs » à 3,64 €)', () => {
    const r = buildResult(product(), parseQuery('oeufs plein air'), now);
    expect(r.price.normalized).toEqual({ value: 0.04, measure: 'PER_UNIT', label: 'EUR/unité' });
    expect(r.quality.flags).toEqual(['IMPLAUSIBLE_UNIT_PRICE']);
    expect(r.excludedFromCheapest).toBe(true);
    expect(r.quantity).toBe(100);
  });

  it('signale quantité inconnue et prix ancien', () => {
    const r = buildResult(product({ quantity: null, unit: null, source: { ...product().source, observedAt: '2026-02-14' } }), parseQuery('oeufs'), now);
    expect(r.quality.flags).toEqual(['UNKNOWN_QUANTITY', 'STALE_PRICE']);
    expect(r.source).toMatchObject({ ageDays: 289, stale: true });
    expect(r.excludedFromCheapest).toBe(false);
  });

  it('calcule prix effectif et prix normalisé avec une réduction immédiate valide', () => {
    const r = buildResult(
      product({ name: 'Steak haché 5%', quantity: 250, unit: 'g', price: 4, promotions: [{ type: 'PERCENT_OFF', label: '-25%', percent: 25, validFrom: '2026-11-25', validTo: '2026-12-05' }] }),
      parseQuery('steak haché 5%'),
      now,
    );
    expect(r.price).toMatchObject({ regular: 4, effective: 3, normalized: { value: 12, measure: 'PER_KG' }, regularNormalized: { value: 16 } });
    expect(r.promotions[0]).toMatchObject({ applied: true, notAppliedReason: null });
    expect(r.packagePrice).toBe(3);
  });

  it('prix au kilo direct pour un produit vendu au poids', () => {
    const r = buildResult(product({ name: 'Pommes Gala', pricedBy: 'KILOGRAM', price: 2.49, quantity: null, unit: null }), parseQuery('pommes'), now);
    expect(r.price.normalized).toEqual({ value: 2.49, measure: 'PER_KG', label: 'EUR/kg' });
    expect(r.packagePrice).toBeNull();
    expect(qualityFlags(parseQuery('pommes'), r.match, r.normalized, false)).toEqual([]);
  });
});
