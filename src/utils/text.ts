/** Minuscules, sans accents ni ligatures, ponctuation remplacée par des espaces. */
export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&quot;|&amp;|&#39;/g, ' ')
    .replace(/[^a-z0-9%.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_WORDS = new Set([
  'de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'a', 'au', 'aux', 'et', 'en', 'un', 'une', 'pour', 'avec', 'sur', 'x',
]);

const INVARIABLE = new Set(['sans', 'gras', 'frais', 'pois', 'noix', 'bras', 'dos', 'mais', 'anchois']);

/** Singulier approximatif suffisant pour la recherche (steaks -> steak, hachés -> hache). */
export function stem(token: string): string {
  if (INVARIABLE.has(token)) return token;
  if (token.length > 3 && /(s|x)$/.test(token) && !/(ss|us)$/.test(token)) return token.slice(0, -1);
  return token;
}

/** Mots significatifs (hors mots vides, nombres et pourcentages). */
export function tokenize(value: string): string[] {
  return normalizeText(value)
    .split(' ')
    .map((t) => t.replace(/^[.,]+|[.,]+$/g, ''))
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t) && !/\d/.test(t))
    .map(stem);
}

export function decodeHtmlEntities(value: string): string {
  return value.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&apos;/g, "'");
}
