import { NormalizedProduct } from './types';
import { parseQuantity } from './units';
import { STORE_ID_RE } from '../validators/komparo.validators';
import { Checker } from '../utils/validation';

export const MAX_RECEIPT_LINES = 200;
export const MAX_LINE_TOTAL_EUR = 500;
export const MAX_RECEIPT_TOTAL_EUR = 5000;
export const RECEIPT_SOURCE_NAME = 'Ticket de caisse';

export interface ReceiptLine {
  label: string;
  /** Nombre d'articles achetés (1 pour un produit au poids). */
  quantity: number;
  /** Poids acheté pour un produit vendu au poids. */
  weightKg: number | null;
  /** Montant payé pour la ligne, remise de la ligne déduite. */
  total: number;
}

export interface ReceiptInput {
  storeId: string | null;
  merchant: string | null;
  purchasedOn: string;
  total: number | null;
  lines: ReceiptLine[];
}

const DAY_MS = 86_400_000;
const cents = (v: number) => Math.round(v * 100) / 100;
const cleanText = (v: string) => v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

/** `YYYY-MM-DD` réel, ni futur ni antérieur à 5 ans. */
export function validDay(value: unknown, now: Date): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) return false;
  return time <= now.getTime() + DAY_MS && time >= now.getTime() - 5 * 365 * DAY_MS;
}

/** Valide une ligne ; les erreurs sont préfixées par `path` (ex. `lines[2].`). */
export function checkLine(src: Record<string, any>, path: string, errors: Record<string, string>): ReceiptLine | null {
  const c = new Checker(path);
  const label = c.string(src, 'label', { required: true, min: 2, max: 120 });
  const quantity = c.number(src, 'quantity', { min: 0.001, max: 99 });
  const weightKg = c.number(src, 'weightKg', { min: 0.001, max: 50, nullable: true });
  const total = c.number(src, 'total', { required: true, min: 0.01, max: MAX_LINE_TOTAL_EUR });
  Object.assign(errors, c.errors);
  if (c.hasErrors || label === undefined || total === undefined || total === null) return null;
  return {
    label: cleanText(label),
    quantity: weightKg ? 1 : Math.max(1, Math.round(quantity ?? 1)),
    weightKg: weightKg ? Math.round(weightKg * 1000) / 1000 : null,
    total: cents(total),
  };
}

/** Validation stricte d'un ticket envoyé par l'application (après vérification par l'utilisateur). */
export function validateReceiptInput(body: Record<string, any>, now = new Date()): ReceiptInput {
  const c = new Checker();
  const storeId = c.string(body, 'storeId', { max: 40, pattern: STORE_ID_RE });
  const merchant = c.string(body, 'merchant', { max: 80 });
  const total = c.number(body, 'total', { min: 0, max: MAX_RECEIPT_TOTAL_EUR, nullable: true });
  const purchasedOn = c.string(body, 'purchasedOn', { required: true });
  if (purchasedOn && !validDay(purchasedOn, now)) c.errors.purchasedOn = 'Date attendue au format AAAA-MM-JJ (passée, de moins de 5 ans)';

  const rawLines = body.lines;
  const lines: ReceiptLine[] = [];
  if (!Array.isArray(rawLines) || rawLines.length === 0) c.errors.lines = 'Au moins une ligne est requise';
  else if (rawLines.length > MAX_RECEIPT_LINES) c.errors.lines = `Maximum ${MAX_RECEIPT_LINES} lignes`;
  else {
    rawLines.forEach((raw, i) => {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        c.errors[`lines[${i}]`] = 'Doit être un objet';
        return;
      }
      const line = checkLine(raw, `lines[${i}].`, c.errors);
      if (line) lines.push(line);
    });
  }
  c.done();
  return { storeId: storeId ?? null, merchant: merchant ? cleanText(merchant) : null, purchasedOn: purchasedOn!, total: total ?? null, lines };
}

export interface ReceiptAnalysis {
  merchant: string | null;
  purchasedOn: string | null;
  total: number | null;
  sumOfLines: number;
  lines: ReceiptLine[];
  warnings: string[];
}

/**
 * Contrôle la sortie du modèle de lecture : ce qu'il renvoie n'est jamais cru sur parole. Les lignes invalides sont
 * écartées, la date et le total sont vérifiés, et l'écart entre la somme des lignes et le total est signalé.
 */
export function sanitizeAnalysis(raw: unknown, now = new Date()): ReceiptAnalysis {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, any>) : {};
  const warnings: string[] = [];

  const lines: ReceiptLine[] = [];
  let dropped = 0;
  const rawLines: unknown[] = Array.isArray(src.lines) ? src.lines.slice(0, MAX_RECEIPT_LINES) : [];
  for (const item of rawLines) {
    const line = item && typeof item === 'object' ? checkLine(item as Record<string, any>, '', {}) : null;
    if (line) lines.push(line);
    else dropped++;
  }
  if (dropped) warnings.push(`${dropped} ligne(s) illisible(s) ou invalide(s) ont été ignorées.`);
  if (!lines.length) warnings.push('Aucune ligne de produit reconnue : vérifier que la photo est nette et complète.');

  const purchasedOn = validDay(src.date, now) ? src.date : null;
  if (!purchasedOn) warnings.push('Date du ticket non reconnue : à renseigner.');

  const total = typeof src.total === 'number' && Number.isFinite(src.total) && src.total > 0 && src.total <= MAX_RECEIPT_TOTAL_EUR ? cents(src.total) : null;
  const sumOfLines = cents(lines.reduce((sum, l) => sum + l.total, 0));
  if (total !== null && lines.length && Math.abs(sumOfLines - total) > 0.05) {
    warnings.push(`La somme des lignes (${sumOfLines.toFixed(2)} €) ne correspond pas au total du ticket (${total.toFixed(2)} €) : vérifier les lignes.`);
  }

  const merchant = typeof src.merchant === 'string' && cleanText(src.merchant) ? cleanText(src.merchant).slice(0, 80) : null;
  return { merchant, purchasedOn, total, sumOfLines, lines, warnings };
}

/**
 * Transforme une ligne de ticket en offre comparable : prix réellement payé, à la date du ticket.
 * Un produit au poids est valorisé au kilo ; un produit emballé au prix d'un conditionnement (la taille est lue dans le libellé).
 */
export function receiptLineToProduct(
  receipt: { id: string; storeId: string; purchasedOn: string; createdAt: Date },
  line: ReceiptLine,
  index: number,
): NormalizedProduct {
  const base = {
    collector: 'receipt' as const,
    storeId: receipt.storeId,
    productId: `${receipt.id}-${index}`,
    ean: null,
    name: line.label,
    brand: null,
    description: null,
    category: null,
    packaging: null,
    currency: 'EUR',
    promotions: [],
    availability: 'UNKNOWN' as const,
    productUrl: null,
    imageUrl: null,
    source: {
      name: RECEIPT_SOURCE_NAME,
      kind: 'PERSONAL_RECEIPT' as const,
      url: null,
      observedAt: `${receipt.purchasedOn}T12:00:00.000Z`,
      proofType: 'RECEIPT',
      reference: `receipt:${receipt.id}:${index}`,
    },
    collectedAt: receipt.createdAt.toISOString(),
  };

  if (line.weightKg) {
    return { ...base, quantity: Math.round(line.weightKg * 1000), unit: 'g', packCount: null, price: cents(line.total / line.weightKg), pricedBy: 'KILOGRAM' };
  }
  const size = parseQuantity(line.label);
  return {
    ...base,
    quantity: size?.value ?? null,
    unit: size?.unit ?? null,
    packCount: size?.packCount ?? null,
    price: cents(line.total / line.quantity),
    pricedBy: 'PACKAGE',
  };
}
