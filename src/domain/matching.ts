import { productAttributes } from './attributes';
import { matchesCategory } from './categories';
import { MatchLevel } from './constants';
import { AttributeValue, MatchResult, NormalizedProduct, ParsedQuery } from './types';
import { tokenize } from '../utils/text';

function sameValue(a: AttributeValue, b: AttributeValue): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.01;
  return a === b;
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Classe un produit par rapport à la recherche :
 * - IDENTICAL : même code-barres que la recherche ;
 * - EQUIVALENT : même catégorie (ou tous les mots) et tous les critères demandés vérifiés ;
 * - SIMILAR : proche mais un critère diffère ou ne peut pas être vérifié (au moins la moitié des mots,
 *   dont le premier, qui désigne le produit) ;
 * - NOT_COMPARABLE : autre produit (catégorie exclue, trop peu de mots communs).
 * La similarité des noms seule ne suffit jamais à conclure à l'équivalence.
 */
export function classifyProduct(query: ParsedQuery, product: Pick<NormalizedProduct, 'name' | 'brand' | 'ean'>): MatchResult {
  if (query.ean) {
    return product.ean === query.ean
      ? { level: 'IDENTICAL', score: 1, checked: ['ean'], mismatched: [], unknown: [] }
      : { level: 'NOT_COMPARABLE', score: 0, checked: [], mismatched: ['ean'], unknown: [], reason: 'Code-barres différent' };
  }

  const nameTokens = new Set(tokenize(product.name));
  const allTokens = new Set([...nameTokens, ...tokenize(product.brand ?? '')]);
  const covered = query.tokens.filter((t) => allTokens.has(t)).length;
  const coverage = query.tokens.length ? covered / query.tokens.length : 0;
  // Le premier mot d'une recherche en français désigne le produit (« steak » haché, « sucre » en poudre).
  const hasHead = query.tokens.length > 0 && allTokens.has(query.tokens[0]);

  let candidate: MatchLevel;
  let categoryHit = false;
  const category = query.category;
  if (category) {
    const { hit, excludedBy } = matchesCategory(category, nameTokens);
    if (excludedBy) {
      return { level: 'NOT_COMPARABLE', score: round(coverage * 0.3), checked: [], mismatched: ['category'], unknown: [], reason: `Autre produit (« ${excludedBy} »)` };
    }
    categoryHit = hit;
    candidate = hit ? 'EQUIVALENT' : coverage >= 0.5 && hasHead ? 'SIMILAR' : 'NOT_COMPARABLE';
  } else {
    candidate = coverage === 1 ? 'EQUIVALENT' : coverage >= 0.5 && hasHead ? 'SIMILAR' : 'NOT_COMPARABLE';
  }
  if (candidate === 'NOT_COMPARABLE') {
    return { level: 'NOT_COMPARABLE', score: round(coverage * 0.3), checked: [], mismatched: [], unknown: [], reason: 'Trop peu de critères communs' };
  }

  const attrs = productAttributes(product.name, categoryHit ? category : null);
  const required = new Set(Object.keys(query.attributes));
  if (category && categoryHit) {
    for (const key of category.critical) if (key in (category.productDefaults ?? {})) required.add(key);
  }
  const expected = { ...(categoryHit ? category?.productDefaults ?? {} : {}), ...query.attributes };

  const checked: string[] = [];
  const mismatched: string[] = [];
  const unknown: string[] = [];
  for (const key of required) {
    const want = expected[key];
    const got = attrs[key];
    if (got === undefined) unknown.push(key);
    else if (sameValue(want, got)) checked.push(key);
    else mismatched.push(key);
  }

  const level: MatchLevel = candidate === 'EQUIVALENT' && mismatched.length === 0 && unknown.length === 0 ? 'EQUIVALENT' : 'SIMILAR';
  const attrScore = required.size ? checked.length / required.size : 1;
  const score = round(Math.max(0, Math.min(1, 0.45 * coverage + 0.3 * (categoryHit ? 1 : 0) + 0.25 * attrScore - 0.15 * mismatched.length)));
  const reason = mismatched.length
    ? `Critère(s) différent(s) : ${mismatched.join(', ')}`
    : unknown.length
      ? `Critère(s) non vérifiable(s) : ${unknown.join(', ')}`
      : undefined;
  return { level, score, checked, mismatched, unknown, ...(reason ? { reason } : {}) };
}
