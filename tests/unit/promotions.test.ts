import { applyImmediate, evaluatePromotions } from '../../src/domain/promotions';
import { Promotion } from '../../src/domain/types';

const at = new Date('2026-11-30T10:00:00Z');

describe('promotions', () => {
  it('applique une réduction en pourcentage, en montant ou un nouveau prix', () => {
    expect(applyImmediate(10, { type: 'PERCENT_OFF', label: '-20%', percent: 20 })).toBe(8);
    expect(applyImmediate(10, { type: 'AMOUNT_OFF', label: '-1€', amount: 1 })).toBe(9);
    expect(applyImmediate(10, { type: 'NEW_PRICE', label: 'Promo', promoPrice: 7.5 })).toBe(7.5);
  });

  it("n'applique jamais une promotion conditionnelle, fidélité ou aux conditions inconnues", () => {
    expect(applyImmediate(10, { type: 'CONDITIONAL', label: '2e à -50%', condition: { minQuantity: 2, description: 'lot' } })).toBe('CONDITIONAL');
    expect(applyImmediate(10, { type: 'PERCENT_OFF', label: '-30% dès 2', percent: 30, condition: { minQuantity: 2, description: 'dès 2' } })).toBe('CONDITIONAL');
    expect(applyImmediate(10, { type: 'LOYALTY', label: 'Carte', promoPrice: 8 })).toBe('LOYALTY_REQUIRED');
    expect(applyImmediate(10, { type: 'UNKNOWN', label: '?' })).toBe('UNKNOWN_TERMS');
    expect(applyImmediate(10, { type: 'PERCENT_OFF', label: 'sans valeur' })).toBe('UNKNOWN_TERMS');
  });

  it('rejette une promotion incohérente', () => {
    expect(applyImmediate(5, { type: 'NEW_PRICE', label: 'x', promoPrice: 6 })).toBe('INCONSISTENT');
    expect(applyImmediate(5, { type: 'AMOUNT_OFF', label: 'x', amount: 6 })).toBe('INCONSISTENT');
  });

  it('respecte la période de validité', () => {
    const future: Promotion = { type: 'PERCENT_OFF', label: 'x', percent: 10, validFrom: '2026-12-05' };
    const past: Promotion = { type: 'PERCENT_OFF', label: 'x', percent: 10, validTo: '2026-11-29' };
    const today: Promotion = { type: 'PERCENT_OFF', label: 'x', percent: 10, validFrom: '2026-11-30', validTo: '2026-11-30' };
    expect(evaluatePromotions(10, [future], at).notApplied[0].reason).toBe('NOT_STARTED');
    expect(evaluatePromotions(10, [past], at).notApplied[0].reason).toBe('EXPIRED');
    expect(evaluatePromotions(10, [today], at).effectivePrice).toBe(9);
  });

  it("n'applique pas une promotion constatée un autre jour sans période connue", () => {
    const seen: Promotion = { type: 'NEW_PRICE', label: 'Promo', promoPrice: 2, observedOn: '2026-03-28' };
    const r = evaluatePromotions(3, [seen], at);
    expect(r.effectivePrice).toBe(3);
    expect(r.notApplied[0].reason).toBe('VALIDITY_UNKNOWN');
    expect(evaluatePromotions(3, [{ ...seen, observedOn: '2026-11-30' }], at).effectivePrice).toBe(2);
  });

  it('retient la meilleure réduction sans cumul', () => {
    const a: Promotion = { type: 'PERCENT_OFF', label: '-10%', percent: 10 };
    const b: Promotion = { type: 'AMOUNT_OFF', label: '-3€', amount: 3 };
    const r = evaluatePromotions(10, [a, b], at);
    expect(r.effectivePrice).toBe(7);
    expect(r.applied).toBe(b);
    expect(r.notApplied).toEqual([{ promotion: a, reason: 'NOT_CUMULATIVE' }]);
  });
});
