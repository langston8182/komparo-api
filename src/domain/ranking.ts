import { MatchLevel, SortKey } from './constants';
import { NormalizedPrice } from './pricing';
import { Measure } from './types';

export interface Rankable {
  resultId: string;
  storeId: string;
  matchLevel: MatchLevel;
  matchScore: number;
  /** Prix du conditionnement après réductions immédiates (null si vendu au poids sans conditionnement connu). */
  packagePrice: number | null;
  normalized: NormalizedPrice | null;
  /** Données douteuses (prix unitaire invraisemblable…) : affiché mais jamais désigné comme le moins cher. */
  excludedFromCheapest?: boolean;
}

const TIER: Record<MatchLevel, number> = { IDENTICAL: 0, EQUIVALENT: 0, SIMILAR: 1, NOT_COMPARABLE: 2 };
const MEASURE_PRIORITY: Measure[] = ['PER_KG', 'PER_L', 'PER_UNIT'];

/** Mesure la plus représentée parmi les produits comparables (départage : kg, L, unité). */
export function dominantMeasure(items: Rankable[]): Measure | null {
  const counts = new Map<Measure, number>();
  for (const it of items) if (it.normalized && it.matchLevel !== 'NOT_COMPARABLE') counts.set(it.normalized.measure, (counts.get(it.normalized.measure) ?? 0) + 1);
  let best: Measure | null = null;
  for (const m of MEASURE_PRIORITY) if ((counts.get(m) ?? 0) > (best ? counts.get(best)! : 0)) best = m;
  return best;
}

const cmp = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Tri déterministe. Les niveaux de correspondance forment des paliers (identiques/équivalents, similaires,
 * non comparables) ; le critère choisi ordonne chaque palier. `MATCH` trie d'abord par score.
 */
export function sortResults<T extends Rankable>(items: T[], sortBy: SortKey): T[] {
  const measure = dominantMeasure(items);
  const normalizedKey = (it: Rankable) =>
    it.normalized ? (it.normalized.measure === measure ? it.normalized.value : 1e9 + it.normalized.value) : Number.POSITIVE_INFINITY;
  const packageKey = (it: Rankable) => it.packagePrice ?? Number.POSITIVE_INFINITY;
  return [...items].sort((a, b) => {
    if (sortBy === 'MATCH') {
      return cmp(b.matchScore, a.matchScore) || cmp(normalizedKey(a), normalizedKey(b)) || a.resultId.localeCompare(b.resultId);
    }
    const primary = sortBy === 'PACKAGE_PRICE' ? packageKey : normalizedKey;
    const secondary = sortBy === 'PACKAGE_PRICE' ? normalizedKey : packageKey;
    return (
      cmp(TIER[a.matchLevel], TIER[b.matchLevel]) ||
      cmp(primary(a), primary(b)) ||
      cmp(secondary(a), secondary(b)) ||
      cmp(b.matchScore, a.matchScore) ||
      a.resultId.localeCompare(b.resultId)
    );
  });
}

export interface CheapestDecision {
  resultId: string;
  storeId: string;
  value: number;
  measure: Measure;
  criteria: {
    measure: Measure;
    matchLevels: MatchLevel[];
    promotions: 'IMMEDIATE_ONLY';
    candidates: number;
    tieBreakers: string[];
  };
}

/**
 * Produit le moins cher : plus petit prix normalisé (après réductions immédiates) parmi les produits
 * identiques/équivalents de la mesure dominante ; à défaut parmi les produits similaires.
 * Les résultats aux données douteuses sont écartés.
 */
export function findCheapest(items: Rankable[]): CheapestDecision | null {
  for (const levels of [['IDENTICAL', 'EQUIVALENT'], ['SIMILAR']] as MatchLevel[][]) {
    const pool = items.filter((it) => levels.includes(it.matchLevel) && it.normalized && !it.excludedFromCheapest);
    if (!pool.length) continue;
    const measure = dominantMeasure(pool)!;
    const candidates = pool.filter((it) => it.normalized!.measure === measure);
    const best = sortResults(candidates, 'NORMALIZED_PRICE')[0];
    return {
      resultId: best.resultId,
      storeId: best.storeId,
      value: best.normalized!.value,
      measure,
      criteria: {
        measure,
        matchLevels: levels,
        promotions: 'IMMEDIATE_ONLY',
        candidates: candidates.length,
        tieBreakers: ['packagePrice', 'matchScore', 'resultId'],
      },
    };
  }
  return null;
}
