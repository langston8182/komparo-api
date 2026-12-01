import { CategoryDef, ProductAttributes } from './types';
import { normalizeText } from '../utils/text';

const ANIMALS: Array<[RegExp, string]> = [
  [/\b(vegetal|vegetale|vegan|soja|veggie|vegetarien)\b/, 'plant'],
  [/\bveau\b/, 'veal'],
  [/\b(porc|cochon)\b/, 'pork'],
  [/\b(poulet|volaille)\b/, 'chicken'],
  [/\bdinde\b/, 'turkey'],
  [/\b(agneau|mouton)\b/, 'lamb'],
  [/\b(cheval|chevaline)\b/, 'horse'],
  [/\b(boeuf|bovin|vbf|charolais|charolaise|limousine)\b/, 'beef'],
];

function percent(text: string, bare: boolean): number | null {
  const fat = text.match(/(\d+(?:[.,]\d+)?)\s*%\s*(?:de\s+)?(?:mg|m g|mat\.? gr|matieres? grasses?)\b/);
  if (fat) return Number(fat[1].replace(',', '.'));
  if (!bare) return null;
  for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)) {
    const value = Number(m[1].replace(',', '.'));
    if (value > 0 && value < 100) return value;
  }
  return null;
}

/**
 * Caractéristiques déterminantes lues dans un libellé (requête ou produit).
 * Seules les informations explicitement présentes sont retournées.
 */
export function extractAttributes(rawText: string, category: CategoryDef | null): ProductAttributes {
  const text = normalizeText(rawText);
  const out: ProductAttributes = {};

  const fat = percent(text, !!category?.bareFatPercent);
  if (fat !== null) out.fatPercentage = fat;

  if (/\bbio(logique)?s?\b/.test(text)) out.organic = true;

  if (category?.id === 'beurre') {
    const light = /\b(allege|allegee|leger|legere|light|teneur reduite|demi beurre)\b/.test(text);
    if (light || (fat !== null && fat < 75)) out.reducedFat = true;
  }

  if (/\b(surgele|surgeles|surgelee|surgelees|congele|congelee|congeles)\b/.test(text)) out.storageType = 'frozen';
  else if (/\bfrais\b|\bfraiche\b/.test(text) && category?.id !== 'lait') out.storageType = 'fresh';

  if (/\bdemi[ -]?ecreme/.test(text)) out.milkFat = 'semi-skimmed';
  else if (/\becreme/.test(text)) out.milkFat = 'skimmed';
  else if (/\bentier\b/.test(text)) out.milkFat = 'whole';

  if (/\bdemi[ -]?sel\b/.test(text)) out.butterSalt = 'semi-salted';
  else if (/\bdoux\b/.test(text)) out.butterSalt = 'unsalted';
  else if (/\b(sale|au sel|sel de)\b/.test(text) && category?.id === 'beurre') out.butterSalt = 'salted';

  if (category?.id === 'sucre') {
    if (/\bmorceaux?\b/.test(text)) out.sugarForm = 'cubes';
    else if (/\b(poudre|semoule|cristal|cristallise)\b/.test(text)) out.sugarForm = 'powder';
  }

  if (category?.id === 'oeufs') {
    if (/\bplein air\b/.test(text)) out.eggRearing = 'free-range';
    else if (/\bau sol\b|\belevees? au sol\b/.test(text)) out.eggRearing = 'barn';
    else if (/\bcage\b/.test(text)) out.eggRearing = 'cage';
  }

  for (const [re, animal] of ANIMALS) {
    if (re.test(text)) {
      out.animal = animal;
      break;
    }
  }
  return out;
}

/** Attributs d'un produit, complétés par les valeurs implicites de sa catégorie. */
export function productAttributes(text: string, category: CategoryDef | null): ProductAttributes {
  return { ...(category?.productDefaults ?? {}), ...extractAttributes(text, category) };
}
