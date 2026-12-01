import { BaseUnit, Measure, Quantity } from './types';
import { normalizeText } from '../utils/text';

const FACTORS: Record<string, { unit: BaseUnit; factor: number }> = {
  kg: { unit: 'g', factor: 1000 },
  kilo: { unit: 'g', factor: 1000 },
  kilos: { unit: 'g', factor: 1000 },
  g: { unit: 'g', factor: 1 },
  gr: { unit: 'g', factor: 1 },
  grs: { unit: 'g', factor: 1 },
  mg: { unit: 'g', factor: 0.001 },
  l: { unit: 'ml', factor: 1000 },
  litre: { unit: 'ml', factor: 1000 },
  litres: { unit: 'ml', factor: 1000 },
  dl: { unit: 'ml', factor: 100 },
  cl: { unit: 'ml', factor: 10 },
  ml: { unit: 'ml', factor: 1 },
};

const UNIT_RE = '(kg|kilos?|grs?|g|mg|litres?|l|dl|cl|ml)';
const NUM_RE = '(\\d+(?:[.,]\\d+)?)';
const COUNT_WORDS = '(?:pieces?|pcs?|unites?|u|oeufs?|sachets?|capsules?|dosettes?|tranches?|steaks?|portions?|rouleaux?|bouteilles?|briques?|pots?|canettes?)';

const num = (s: string) => Number(s.replace(',', '.'));

function toBase(value: number, unitToken: string): { value: number; unit: BaseUnit } | null {
  const f = FACTORS[unitToken];
  if (!f || !(value > 0)) return null;
  return { value: Math.round(value * f.factor * 1000) / 1000, unit: f.unit };
}

/**
 * Extrait une quantité d'un libellé (« 4 x 125 g », « 1,5 L », « 6x33cl », « 12 oeufs »).
 * Retourne `null` plutôt que de deviner.
 */
export function parseQuantity(text: string | null | undefined): Quantity | null {
  if (!text) return null;
  const s = normalizeText(text).replace(/(\d)\s*[x×*]\s*(\d)/g, '$1 x $2');

  let m = s.match(new RegExp(`(\\d+)\\s*x\\s*${NUM_RE}\\s*${UNIT_RE}\\b`));
  if (m) {
    const each = toBase(num(m[2]), m[3]);
    const count = Number(m[1]);
    if (each && count > 0) return { value: round3(each.value * count), unit: each.unit, packCount: count };
  }
  m = s.match(new RegExp(`${NUM_RE}\\s*${UNIT_RE}\\s*x\\s*(\\d+)\\b`));
  if (m) {
    const each = toBase(num(m[1]), m[2]);
    const count = Number(m[3]);
    if (each && count > 0) return { value: round3(each.value * count), unit: each.unit, packCount: count };
  }
  m = s.match(new RegExp(`${NUM_RE}\\s*${UNIT_RE}\\b`));
  if (m) {
    const base = toBase(num(m[1]), m[2]);
    if (base) return base;
  }
  m = s.match(new RegExp(`\\b(\\d+)\\s*${COUNT_WORDS}\\b`)) ?? s.match(/\bx\s*(\d+)\b/);
  if (m && Number(m[1]) > 0) return { value: Number(m[1]), unit: 'unit', packCount: Number(m[1]) };
  return null;
}

/** Quantité issue d'Open Food Facts (`product_quantity` + `product_quantity_unit`). */
export function quantityFromValue(value: number | null | undefined, unit: string | null | undefined): Quantity | null {
  if (value === null || value === undefined || !(value > 0)) return null;
  const token = (unit ?? 'g').toLowerCase().trim();
  if (['unit', 'unite', 'piece', 'pieces', 'u'].includes(token)) return { value, unit: 'unit' };
  return toBase(value, token);
}

export function measureOf(unit: BaseUnit): Measure {
  if (unit === 'g') return 'PER_KG';
  if (unit === 'ml') return 'PER_L';
  return 'PER_UNIT';
}

export function measureLabel(measure: Measure): string {
  return { PER_KG: 'EUR/kg', PER_L: 'EUR/L', PER_UNIT: 'EUR/unité' }[measure];
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
