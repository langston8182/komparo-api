import { extractAttributes } from './attributes';
import { detectCategory } from './categories';
import { ParsedQuery } from './types';
import { normalizeText, tokenize } from '../utils/text';

const EAN_RE = /^(\d{8}|\d{12,14})$/;

/**
 * Interprétation déterministe d'une recherche utilisateur : jetons, catégorie, critères (matière grasse, bio…)
 * et termes à transmettre aux sources plein texte.
 */
export function parseQuery(raw: string): ParsedQuery {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  const compact = trimmed.replace(/\s/g, '');
  if (EAN_RE.test(compact)) {
    return { raw: trimmed, normalized: compact, tokens: [], ean: compact, category: null, attributes: {}, searchTerms: [], interpretedBy: 'RULES' };
  }
  const tokens = tokenize(trimmed);
  const category = detectCategory(tokens);
  const attributes = extractAttributes(trimmed, category);
  return {
    raw: trimmed,
    normalized: normalizeText(trimmed),
    tokens,
    ean: null,
    category,
    attributes,
    searchTerms: buildSearchTerms(trimmed, tokens, category?.searchTerms ?? []),
    interpretedBy: 'RULES',
  };
}

/**
 * Termes plein texte : la saisie sans critères chiffrés, ses variantes accentuées/non accentuées,
 * puis les termes de la catégorie. Limité à 4 pour borner le nombre d'appels.
 */
function buildSearchTerms(raw: string, tokens: string[], categoryTerms: string[]): string[] {
  const words = raw
    .toLowerCase()
    .replace(/\d+(?:[.,]\d+)?\s*%\s*(mg|m\.g\.|de matières? grasses?)?/g, ' ')
    .replace(/\b(bio|surgel\S*|congel\S*)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const terms = [words, normalizeText(words).replace(/[%.,]/g, '').trim(), ...categoryTerms];
  if (tokens.length > 1) terms.push(tokens.reduce((a, b) => (b.length > a.length ? b : a)));
  return [...new Set(terms.filter((t) => t.length >= 3))].slice(0, 4);
}
