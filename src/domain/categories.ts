import { CategoryDef } from './types';

/**
 * Taxonomie minimale, déterministe. Les mots-clés et exclusions sont des racines normalisées
 * (minuscules, sans accents, singulier) telles que produites par `tokenize`.
 */
export const CATEGORIES: CategoryDef[] = [
  {
    id: 'boeuf-hache',
    label: 'Bœuf haché / steak haché',
    keywords: [['steak', 'hache'], ['boeuf', 'hache'], ['viande', 'hachee'], ['hache', 'pur', 'boeuf']],
    excludes: ['puree', 'emmental', 'lasagne', 'parmentier', 'bolognaise', 'sauce', 'cuisine', 'plat', 'pain', 'burger', 'hamburger', 'cheeseburger', 'boulette', 'frite', 'tomate', 'farci', 'farcie'],
    unitFamily: 'g',
    critical: ['animal', 'fatPercentage', 'storageType', 'organic'],
    productDefaults: { animal: 'beef' },
    bareFatPercent: true,
    searchTerms: ['steak haché', 'haché'],
    plausibleRange: [5, 40],
  },
  {
    id: 'lait',
    label: 'Lait',
    keywords: [['lait']],
    excludes: ['chocolat', 'coco', 'amande', 'avoine', 'soja', 'riz', 'poudre', 'concentre', 'croissance', 'fermente', 'yaourt', 'dessert', 'creme', 'glace', 'biscuit', 'barre', 'corporel', 'demaquillant', 'hydratant', 'confiture', 'confiserie', 'cafe', 'the', 'vanille', 'papillote', 'mousse', 'perle', 'praline', 'noir', 'blanc'],
    unitFamily: 'ml',
    critical: ['milkFat', 'organic'],
    searchTerms: ['lait'],
    plausibleRange: [0.5, 4],
  },
  {
    id: 'beurre',
    label: 'Beurre',
    keywords: [['beurre']],
    excludes: ['cacahuete', 'biscuit', 'sable', 'croissant', 'brioche', 'gateau', 'pate', 'galette', 'cookie', 'karite', 'madeleine', 'palmier', 'pain', 'sauce', 'escargot'],
    unitFamily: 'g',
    critical: ['butterSalt', 'reducedFat', 'organic'],
    productDefaults: { reducedFat: false },
    bareFatPercent: true,
    searchTerms: ['beurre'],
    plausibleRange: [4, 30],
  },
  {
    id: 'oeufs',
    label: 'Œufs',
    keywords: [['oeuf']],
    excludes: ['chocolat', 'pate', 'paque', 'kinder', 'nouille', 'coquillette', 'mayonnaise', 'brioche', 'surprise', 'corbeille', 'coffret', 'boite', 'panier', 'decoration'],
    unitFamily: 'unit',
    critical: ['eggRearing', 'organic'],
    searchTerms: ['oeufs', 'œufs'],
    plausibleRange: [0.1, 1.5],
  },
  {
    id: 'pates',
    label: 'Pâtes alimentaires',
    keywords: [['pate'], ['spaghetti'], ['penne'], ['coquillette'], ['tagliatelle'], ['fusilli'], ['macaroni']],
    excludes: ['feuilletee', 'brisee', 'sablee', 'pizza', 'tartiner', 'crepe', 'amande', 'fruit', 'dentifrice', 'curry', 'sucre', 'bolognaise', 'carbonara', 'cuisine', 'plat', 'gratin', 'salade', 'jambon', 'croute', 'fromage', 'boursin', 'foie', 'rillette', 'campagne', 'volaille', 'pizza'],
    unitFamily: 'g',
    critical: ['organic'],
    searchTerms: ['pâtes', 'spaghetti', 'penne'],
    plausibleRange: [0.5, 15],
  },
  {
    id: 'riz',
    label: 'Riz',
    keywords: [['riz']],
    excludes: ['lait', 'gateau', 'galette', 'souffle', 'cake', 'creme', 'dessert', 'vinaigre', 'salade', 'poulet', 'cuisine', 'plat', 'paella', 'boisson'],
    unitFamily: 'g',
    critical: ['organic'],
    searchTerms: ['riz'],
    plausibleRange: [0.8, 15],
  },
  {
    id: 'farine',
    label: 'Farine',
    keywords: [['farine']],
    excludes: ['preparation', 'pain', 'gateau', 'crepe'],
    unitFamily: 'g',
    critical: ['organic'],
    searchTerms: ['farine'],
    plausibleRange: [0.4, 6],
  },
  {
    id: 'sucre',
    label: 'Sucre',
    keywords: [['sucre', 'poudre'], ['sucre', 'semoule'], ['sucre', 'cristal'], ['sucre', 'canne'], ['sucre', 'morceau'], ['sucre', 'blanc']],
    excludes: ['glace', 'sirop', 'biscuit', 'gateau', 'chocolat', 'bonbon', 'confiture', 'compote', 'boisson', 'pop', 'corn', 'popcorn', 'pate', 'sans', 'zero', 'soda', 'cola', 'limonade', 'chewing', 'gomme', 'yaourt', 'nature'],
    unitFamily: 'g',
    critical: ['sugarForm', 'organic'],
    searchTerms: ['sucre'],
    plausibleRange: [0.6, 6],
  },
  {
    id: 'huile-olive',
    label: "Huile d'olive",
    keywords: [['huile', 'olive']],
    excludes: ['thon', 'sardine', 'tomate', 'sechee', 'chip', 'maquereau', 'anchois', 'artichaut', 'savon', 'vinaigrette', 'vinaigre', 'mayonnaise', 'sauce', 'pesto', 'tapenade', 'cracker', 'pain'],
    unitFamily: 'ml',
    critical: ['organic'],
    searchTerms: ["huile d'olive", 'huile olive'],
    plausibleRange: [4, 40],
  },
  {
    id: 'eau',
    label: 'Eau minérale / de source',
    keywords: [['eau', 'minerale'], ['eau', 'source']],
    excludes: ['parfum', 'toilette', 'micellaire', 'javel', 'aromatisee', 'sirop'],
    unitFamily: 'ml',
    critical: [],
    searchTerms: ['eau minérale', 'eau de source'],
    plausibleRange: [0.05, 3],
  },
  {
    id: 'jambon',
    label: 'Jambon',
    keywords: [['jambon']],
    excludes: ['pizza', 'sandwich', 'croque', 'quiche', 'pate', 'coquillette', 'salade', 'feuillete', 'crepe', 'cuisine', 'plat', 'endive', 'gratin'],
    unitFamily: 'g',
    critical: ['organic'],
    searchTerms: ['jambon'],
    plausibleRange: [5, 60],
  },
  {
    id: 'cafe',
    label: 'Café',
    keywords: [['cafe', 'moulu'], ['cafe', 'grain'], ['cafe', 'capsule'], ['cafe', 'soluble']],
    excludes: ['glace', 'creme', 'biscuit', 'yaourt', 'dessert', 'eclair', 'liegeois', 'chocolat'],
    unitFamily: 'g',
    critical: ['organic'],
    searchTerms: ['café'],
    plausibleRange: [5, 80],
  },
  {
    id: 'yaourt-nature',
    label: 'Yaourt nature',
    keywords: [['yaourt', 'nature'], ['yoghourt', 'nature']],
    excludes: ['fruit', 'fraise', 'vanille', 'citron', 'abricot', 'framboise', 'peche', 'myrtille', 'cerise'],
    unitFamily: 'g',
    critical: ['organic'],
    searchTerms: ['yaourt nature'],
    plausibleRange: [1, 10],
  },
  {
    id: 'pommes-de-terre',
    label: 'Pommes de terre',
    keywords: [['pomme', 'terre']],
    excludes: ['chip', 'frite', 'puree', 'dauphine', 'gratin', 'salade', 'rissolee', 'galette', 'potatoe', 'flocon'],
    unitFamily: 'g',
    critical: ['organic'],
    searchTerms: ['pommes de terre'],
    plausibleRange: [0.5, 8],
  },
  {
    id: 'pommes',
    label: 'Pommes',
    keywords: [['pomme']],
    excludes: ['terre', 'compote', 'jus', 'chip', 'tarte', 'puree', 'cidre', 'dauphine', 'frite', 'chausson', 'gateau', 'biscuit', 'boisson', 'vinaigre', 'shampoing', 'shampooing', 'gel'],
    unitFamily: 'g',
    critical: ['organic'],
    searchTerms: ['pommes'],
    plausibleRange: [1, 8],
  },
  {
    id: 'bananes',
    label: 'Bananes',
    keywords: [['banane']],
    excludes: ['chip', 'yaourt', 'gateau', 'biscuit', 'jus', 'compote', 'bonbon', 'boisson', 'dessert'],
    unitFamily: 'g',
    critical: ['organic'],
    searchTerms: ['bananes'],
    plausibleRange: [0.8, 6],
  },
];

export function categoryById(id: string | null | undefined): CategoryDef | null {
  return CATEGORIES.find((c) => c.id === id) ?? null;
}

/** Une catégorie correspond si une alternative de mots-clés est entièrement présente et qu'aucune exclusion n'apparaît. */
export function matchesCategory(category: CategoryDef, tokens: Set<string>): { hit: boolean; excludedBy: string | null } {
  const hit = category.keywords.some((alt) => alt.every((k) => tokens.has(k)));
  const excludedBy = category.excludes.find((e) => tokens.has(e)) ?? null;
  return { hit: hit && !excludedBy, excludedBy };
}

/** Catégorie la plus spécifique (alternative de mots-clés la plus longue) reconnue dans les jetons. */
export function detectCategory(tokens: string[]): CategoryDef | null {
  const set = new Set(tokens);
  let best: { cat: CategoryDef; weight: number } | null = null;
  for (const cat of CATEGORIES) {
    const { hit } = matchesCategory(cat, set);
    if (!hit) continue;
    const weight = Math.max(...cat.keywords.filter((alt) => alt.every((k) => set.has(k))).map((alt) => alt.length));
    if (!best || weight > best.weight) best = { cat, weight };
  }
  return best?.cat ?? null;
}
