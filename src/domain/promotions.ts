import { priceAfterAmount, priceAfterPercent, roundMoney } from './pricing';
import { Promotion } from './types';

export type NotAppliedReason = 'CONDITIONAL' | 'LOYALTY_REQUIRED' | 'NOT_STARTED' | 'EXPIRED' | 'UNKNOWN_TERMS' | 'INCONSISTENT' | 'NOT_CUMULATIVE' | 'VALIDITY_UNKNOWN';

export interface PromotionEvaluation {
  /** Prix payé sans condition à la date donnée. */
  effectivePrice: number;
  applied: Promotion | null;
  notApplied: Array<{ promotion: Promotion; reason: NotAppliedReason }>;
}

function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

function validity(promo: Promotion, at: Date): NotAppliedReason | null {
  const today = dayOf(at.toISOString());
  if (promo.validFrom && dayOf(promo.validFrom) > today) return 'NOT_STARTED';
  if (promo.validTo && dayOf(promo.validTo) < today) return 'EXPIRED';
  if (!promo.validFrom && !promo.validTo && promo.observedOn && dayOf(promo.observedOn) !== today) return 'VALIDITY_UNKNOWN';
  return null;
}

/** Prix après une réduction immédiate, ou la raison pour laquelle elle ne s'applique pas. */
export function applyImmediate(price: number, promo: Promotion): number | NotAppliedReason {
  switch (promo.type) {
    case 'CONDITIONAL':
      return 'CONDITIONAL';
    case 'LOYALTY':
      return 'LOYALTY_REQUIRED';
    case 'UNKNOWN':
      return 'UNKNOWN_TERMS';
    default:
      break;
  }
  if (promo.condition) return 'CONDITIONAL';
  try {
    if (promo.type === 'PERCENT_OFF' && promo.percent != null) return priceAfterPercent(price, promo.percent);
    if (promo.type === 'AMOUNT_OFF' && promo.amount != null) return priceAfterAmount(price, promo.amount);
    if (promo.type === 'NEW_PRICE' && promo.promoPrice != null) {
      return promo.promoPrice >= 0 && promo.promoPrice <= price ? roundMoney(promo.promoPrice) : 'INCONSISTENT';
    }
  } catch {
    return 'INCONSISTENT';
  }
  return 'UNKNOWN_TERMS';
}

/**
 * Applique la meilleure réduction immédiate valide (pas de cumul : les règles de cumul ne sont pas connues).
 * Les promotions conditionnelles, fidélité ou aux conditions incomplètes ne sont jamais appliquées.
 */
export function evaluatePromotions(price: number, promotions: Promotion[], at: Date = new Date()): PromotionEvaluation {
  let effectivePrice = roundMoney(price);
  let applied: Promotion | null = null;
  const notApplied: PromotionEvaluation['notApplied'] = [];
  for (const promotion of promotions) {
    const invalid = validity(promotion, at);
    if (invalid) {
      notApplied.push({ promotion, reason: invalid });
      continue;
    }
    const result = applyImmediate(price, promotion);
    if (typeof result === 'string') {
      notApplied.push({ promotion, reason: result });
      continue;
    }
    if (result < effectivePrice) {
      if (applied) notApplied.push({ promotion: applied, reason: 'NOT_CUMULATIVE' });
      effectivePrice = result;
      applied = promotion;
    } else {
      notApplied.push({ promotion, reason: 'NOT_CUMULATIVE' });
    }
  }
  return { effectivePrice, applied, notApplied };
}
