import { parseQuantity, quantityFromValue, measureOf } from '../../src/domain/units';
import {
  areComparable, normalizePrice, packagePrice, priceAfterAmount, priceAfterPercent, pricePerKg, pricePerLiter, pricePerUnit, roundMoney,
} from '../../src/domain/pricing';

describe('parseQuantity', () => {
  it.each([
    ['500 g', { value: 500, unit: 'g' }],
    ['1kg', { value: 1000, unit: 'g' }],
    ['1,5 L', { value: 1500, unit: 'ml' }],
    ['75cl', { value: 750, unit: 'ml' }],
    ['4 x 125 g', { value: 500, unit: 'g', packCount: 4 }],
    ['6x33cl', { value: 1980, unit: 'ml', packCount: 6 }],
    ['100g x 2', { value: 200, unit: 'g', packCount: 2 }],
    ['12 oeufs', { value: 12, unit: 'unit', packCount: 12 }],
    ['Boîte de 10 pièces', { value: 10, unit: 'unit', packCount: 10 }],
    ['250 mg', { value: 0.25, unit: 'g' }],
  ])('%s', (text, expected) => {
    expect(parseQuantity(text)).toEqual(expected);
  });

  it('retourne null sans quantité exploitable', () => {
    expect(parseQuantity('Steak haché')).toBeNull();
    expect(parseQuantity('')).toBeNull();
    expect(parseQuantity(null)).toBeNull();
    expect(parseQuantity('0 g')).toBeNull();
  });

  it('privilégie la masse sur le nombre de pièces', () => {
    expect(parseQuantity('4 steaks hachés 400 g')).toEqual({ value: 400, unit: 'g' });
  });

  it('lit les quantités Open Food Facts', () => {
    expect(quantityFromValue(1, 'kg')).toEqual({ value: 1000, unit: 'g' });
    expect(quantityFromValue(500, null)).toEqual({ value: 500, unit: 'g' });
    expect(quantityFromValue(1, 'L')).toEqual({ value: 1000, unit: 'ml' });
    expect(quantityFromValue(null, 'g')).toBeNull();
    expect(quantityFromValue(3, 'parsec')).toBeNull();
  });

  it('associe une mesure à chaque unité de base', () => {
    expect(measureOf('g')).toBe('PER_KG');
    expect(measureOf('ml')).toBe('PER_L');
    expect(measureOf('unit')).toBe('PER_UNIT');
  });
});

describe('calculs de prix', () => {
  it('prix au kilogramme', () => {
    expect(pricePerKg(5.95, 500)).toBe(11.9);
    expect(pricePerKg(2.49, 125)).toBe(19.92);
    expect(pricePerKg(15.37, 1000)).toBe(15.37);
  });

  it('prix au litre', () => {
    expect(pricePerLiter(1.05, 1000)).toBe(1.05);
    expect(pricePerLiter(4.5, 1500)).toBe(3);
    expect(pricePerLiter(0.99, 330)).toBe(3);
  });

  it('prix à l’unité et d’un conditionnement', () => {
    expect(pricePerUnit(3.6, 12)).toBe(0.3);
    expect(packagePrice(0.3, 12)).toBe(3.6);
    expect(packagePrice(1.15, 3)).toBe(3.45);
  });

  it('prix après réduction immédiate', () => {
    expect(priceAfterPercent(10, 30)).toBe(7);
    expect(priceAfterPercent(3.99, 34)).toBe(2.63);
    expect(priceAfterAmount(5, 1.5)).toBe(3.5);
    expect(() => priceAfterAmount(1, 2)).toThrow(RangeError);
    expect(() => priceAfterPercent(1, 0)).toThrow(RangeError);
  });

  it('arrondit au centime de façon déterministe', () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
  });

  it('refuse les quantités invalides', () => {
    expect(() => pricePerKg(1, 0)).toThrow(RangeError);
    expect(() => pricePerLiter(-1, 100)).toThrow(RangeError);
  });

  it('normalise selon l’unité et ne compare pas des unités incompatibles', () => {
    const kg = normalizePrice(2.49, 125, 'g');
    const kg2 = normalizePrice(4.49, 250, 'g');
    const l = normalizePrice(1, 1000, 'ml');
    expect(kg).toEqual({ value: 19.92, measure: 'PER_KG' });
    expect(areComparable(kg, kg2)).toBe(true);
    expect(areComparable(kg, l)).toBe(false);
    expect(areComparable(kg, null)).toBe(false);
    expect(normalizePrice(2, null, null)).toBeNull();
  });
});
