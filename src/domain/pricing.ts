import { BaseUnit, Measure } from './types';
import { measureOf } from './units';

/** Arrondi monétaire au centime (demi au supérieur), déterministe. */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function assertPositive(name: string, value: number) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} doit être strictement positif`);
}

function assertPrice(price: number) {
  if (!Number.isFinite(price) || price < 0) throw new RangeError('Le prix doit être positif ou nul');
}

export function pricePerKg(price: number, grams: number): number {
  assertPrice(price);
  assertPositive('La masse', grams);
  return roundMoney((price * 1000) / grams);
}

export function pricePerLiter(price: number, milliliters: number): number {
  assertPrice(price);
  assertPositive('Le volume', milliliters);
  return roundMoney((price * 1000) / milliliters);
}

export function pricePerUnit(price: number, count: number): number {
  assertPrice(price);
  assertPositive('Le nombre d\'unités', count);
  return roundMoney(price / count);
}

/** Prix d'un conditionnement de `count` éléments vendus `unitPrice` pièce. */
export function packagePrice(unitPrice: number, count: number): number {
  assertPrice(unitPrice);
  assertPositive('Le nombre d\'éléments', count);
  return roundMoney(unitPrice * count);
}

export function priceAfterPercent(price: number, percent: number): number {
  assertPrice(price);
  if (!(percent > 0 && percent <= 100)) throw new RangeError('Le pourcentage doit être compris entre 0 et 100');
  return roundMoney(price * (1 - percent / 100));
}

export function priceAfterAmount(price: number, amount: number): number {
  assertPrice(price);
  assertPositive('Le montant de la remise', amount);
  if (amount > price) throw new RangeError('La remise dépasse le prix');
  return roundMoney(price - amount);
}

export interface NormalizedPrice {
  value: number;
  measure: Measure;
}

/** Prix ramené au kg, au litre ou à l'unité selon l'unité de base. `null` si la quantité est inconnue. */
export function normalizePrice(price: number, quantity: number | null, unit: BaseUnit | null): NormalizedPrice | null {
  if (quantity === null || unit === null || !(quantity > 0)) return null;
  const measure = measureOf(unit);
  const value = unit === 'g' ? pricePerKg(price, quantity) : unit === 'ml' ? pricePerLiter(price, quantity) : pricePerUnit(price, quantity);
  return { value, measure };
}

/** Deux prix normalisés ne sont comparables que s'ils portent sur la même mesure. */
export function areComparable(a: NormalizedPrice | null, b: NormalizedPrice | null): boolean {
  return !!a && !!b && a.measure === b.measure;
}
