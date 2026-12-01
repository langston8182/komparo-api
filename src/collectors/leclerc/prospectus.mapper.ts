import { NormalizedProduct, Promotion } from '../../domain/types';
import { parseQuantity } from '../../domain/units';
import { ProspectusMeta, ProspectusProduct } from './prospectus.types';

export const PROSPECTUS_WEB = 'https://nos-catalogues-promos-v2.e.leclerc';
const TEL_PROGRAM = 'Carte E.Leclerc (Ticket E.Leclerc)';

const number = (value: string | null | undefined): number | null => {
  if (value === null || value === undefined || value.trim() === '') return null;
  const n = Number(value.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

const euros = (value: string): number => Number(value.replace(/\s/g, '').replace(',', '.'));
const clean = (value: string | null | undefined): string => (value ?? '').replace(/\s+/g, ' ').trim();
const thousandth = (v: number) => Math.round(v * 1000) / 1000;
const day = (iso: string) => iso.slice(0, 10);

/** Partie de la description qui précède le détail d'un lot (« Par 2 (500 g) : … »). */
function beforeLot(description: string): string {
  const i = description.search(/\bPar\s+\d/);
  return i === -1 ? description : description.slice(0, i);
}

/** « Par 2 (558 g) : 12,79 € au lieu de 19,38 € » -> lot de 2 à 12,79 € (19,38 € au prix normal). */
export function parseLot(description: string): { count: number; lotPrice: number; regularLotPrice: number } | null {
  const m = description.replace(/\s+/g, ' ').match(/Par\s+(\d+)\s*(?:\([^)]*\))?\s*:\s*([\d.,]+)\s*€\s*au lieu de\s*([\d.,]+)\s*€/i);
  if (!m) return null;
  const [count, lotPrice, regularLotPrice] = [Number(m[1]), euros(m[2]), euros(m[3])];
  return count > 1 && lotPrice > 0 && regularLotPrice >= lotPrice ? { count, lotPrice, regularLotPrice } : null;
}

/**
 * Prix par unité de mesure affiché par le catalogue : « Le kg : 29,34 € », « Le L : 1,24 € », « Soit 1,51 € le kg »,
 * « Soit l'œuf du lot indivisible : 0,22 € » ou « Soit 0,55 € la pièce du lot indivisible » (prix à la pièce).
 */
export function advertisedUnitPrice(description: string): { measure: 'g' | 'ml' | 'unit'; value: number } | null {
  const text = beforeLot(description).replace(/\s+/g, ' ');
  const weighed = text.match(/\bLe\s+(kg|kilo|l|litre)\s*:\s*([\d.,]+)\s*€/i);
  if (weighed) return { measure: /^k/i.test(weighed[1]) ? 'g' : 'ml', value: euros(weighed[2]) };
  const perWeight = text.match(/\bSoit\s+([\d.,]+)\s*€\s*(?:le|par|du)\s+(kg|kilo|l|litre)\b/i);
  if (perWeight) return { measure: /^k/i.test(perWeight[2]) ? 'g' : 'ml', value: euros(perWeight[1]) };
  const pieceBefore = text.match(/\bSoit\s+([\d.,]+)\s*€\s*(?:la|le|l['’]|par|chaque)?\s*(?:pièce|piece|unité|unite|œuf|oeuf)\b/i);
  if (pieceBefore) return { measure: 'unit', value: euros(pieceBefore[1]) };
  const pieceAfter = text.match(/\bSoit\s+(?:l['’]|la\s+|le\s+)?(?:œuf|oeuf|pièce|piece|unité|unite)[^:]{0,40}:\s*([\d.,]+)\s*€/i);
  return pieceAfter ? { measure: 'unit', value: euros(pieceAfter[1]) } : null;
}

/**
 * Retire le calibre (« Calibre : 88-103g », « Calibre moyen à gros (entre 53 g et 73 g) ») : c'est la taille d'une
 * pièce, jamais le poids du conditionnement vendu.
 */
export function withoutCaliber(description: string): string {
  const range = '\\d+(?:[.,]\\d+)?\\s*(?:kg|g)?\\s*(?:[-/]|à|et|ou)\\s*\\d+(?:[.,]\\d+)?\\s*(?:kg|g|mm|cm)?';
  return description
    .split('\n')
    // Une ligne de calibre sans prix disparaît ; avec un prix (« … Soit 0,55 € la pièce »), seul le calibre est retiré.
    .filter((line) => !(/^\s*calibre\b/i.test(line) && !line.includes('€')))
    .join('\n')
    .replace(new RegExp(`calibre[^\\d.\\n]*(?:\\(?\\s*entre\\s*)?${range}`, 'gi'), ' ');
}

interface QuantityGuess {
  quantity: number | null;
  unit: 'g' | 'ml' | 'unit' | null;
  packCount: number | null;
}

/**
 * Quantité du produit. Candidats : total entre parenthèses (« 4x125 g + 250 g offerts (750 g) »), première quantité de
 * la description, quantité du nom. Si le catalogue affiche un prix au kg ou au litre, seul un candidat cohérent
 * (à 3 % près) est retenu ; sinon la quantité reste inconnue plutôt que devinée.
 */
export function quantityOf(name: string, rawDescription: string, price: number): QuantityGuess {
  const description = withoutCaliber(rawDescription);
  const head = beforeLot(description);
  const total = head.match(/\(\s*(\d[\d.,]*\s*(?:kg|g|l|cl|ml))\s*\)/i)?.[1];
  const candidates = [total ? parseQuantity(total) : null, parseQuantity(head), parseQuantity(name)].filter((q) => q !== null);
  const advertised = advertisedUnitPrice(rawDescription);
  // Le total entre parenthèses ne porte pas le nombre d'éléments : on le reprend d'un autre candidat de même quantité.
  const guess = (q: NonNullable<(typeof candidates)[number]>): QuantityGuess => ({
    quantity: q.value,
    unit: q.unit,
    packCount: q.packCount ?? candidates.find((c) => c.unit === q.unit && c.value === q.value && c.packCount)?.packCount ?? null,
  });
  if (!advertised) return candidates[0] ? guess(candidates[0]) : { quantity: null, unit: null, packCount: null };
  const gap = (q: { value: number; unit: string }) =>
    Math.abs((advertised.measure === 'unit' ? price / q.value : (price * 1000) / q.value) - advertised.value) / advertised.value;
  const pick = candidates.find((q) => q.unit === advertised.measure && gap(q) <= 0.03);
  if (pick) return guess(pick);
  // Des quantités annoncées qui contredisent le prix : on ne sait pas laquelle est fausse. Sans aucune quantité, on la déduit.
  return candidates.length === 0 ? derivedFromAdvertisedPrice(price, advertised) : { quantity: null, unit: null, packCount: null };
}

/**
 * Le catalogue annonce un prix à la pièce (« Soit 0,55 € la pièce du lot indivisible ») ou au kilo (« Soit 1,51 € le kg »)
 * sans donner la quantité : elle se déduit du prix. 1,65 € à 0,55 € la pièce = lot de 3 ; 3,02 € à 1,51 €/kg = 2 kg.
 * Une pièce n'est retenue que si le nombre obtenu est entier (à 3 % près), sinon la quantité reste inconnue.
 */
function derivedFromAdvertisedPrice(price: number, advertised: { measure: 'g' | 'ml' | 'unit'; value: number }): QuantityGuess {
  const unknown: QuantityGuess = { quantity: null, unit: null, packCount: null };
  if (!(advertised.value > 0)) return unknown;
  if (advertised.measure === 'unit') {
    const count = price / advertised.value;
    const rounded = Math.round(count);
    if (rounded < 1 || rounded > 100 || Math.abs(count - rounded) / rounded > 0.03) return unknown;
    return { quantity: rounded, unit: 'unit', packCount: rounded > 1 ? rounded : null };
  }
  const amount = Math.round((price / advertised.value) * 1000);
  return amount > 0 ? { quantity: amount, unit: advertised.measure, packCount: null } : unknown;
}

/** Prix et promotions d'une ligne de catalogue selon sa mécanique (`discountLabel`). */
export function pricingOf(p: ProspectusProduct, meta: ProspectusMeta): { price: number; promotions: Promotion[] } | null {
  const shelf = number(p.price);
  if (shelf === null || shelf <= 0) return null;
  const validFrom = day(meta.start_date);
  const validTo = day(meta.end_date);
  const label = clean(p.discountLabel);
  const description = clean(p.description);
  const regular = number(p.priceWithoutDiscount);
  const tel = number(p.priceWithTEL);
  const lot = parseLot(description);
  const amount = number(p.discountAmount);
  const discountText = amount ? `-${amount}${p.discountUnit === 'PERCENT' ? ' %' : ' €'}` : '';
  const lotText = lot ? `Par ${lot.count} : ${lot.lotPrice.toFixed(2).replace('.', ',')} € au lieu de ${lot.regularLotPrice.toFixed(2).replace('.', ',')} €` : null;

  switch (label) {
    case 'BRII %':
    case 'BRII EURO':
    case 'Prix simple barré':
      // Réduction immédiate : le prix habituel est le prix barré, le prix en rayon est le prix remisé.
      if (regular !== null && regular > shelf) {
        return { price: regular, promotions: [{ type: 'NEW_PRICE', label: discountText ? `Remise immédiate ${discountText}` : 'Remise immédiate', promoPrice: shelf, validFrom, validTo }] };
      }
      return { price: shelf, promotions: [] };
    case 'TEL %':
    case 'TEL EURO':
    case 'TEL Xeme':
      return {
        price: shelf,
        promotions: [
          tel !== null && tel < shelf
            ? { type: 'LOYALTY', label: `Remise ${discountText || 'fidélité'} sur la carte E.Leclerc`, promoPrice: tel, loyaltyProgram: TEL_PROGRAM, validFrom, validTo }
            : { type: 'UNKNOWN', label: `Offre carte E.Leclerc (${label}) aux conditions non précisées`, validFrom, validTo },
        ],
      };
    case '-X% sur le Xeme produit':
    case 'X+Y OFFERTS':
    case '1 acheté, 1 offert': {
      const minQuantity = lot?.count ?? number(p.discountPriceQty) ?? (label === 'X+Y OFFERTS' ? (number(p.offertX) ?? 0) + (number(p.offertY) ?? 0) : null);
      return {
        price: shelf,
        promotions: [
          {
            type: 'CONDITIONAL',
            label: lotText ?? label,
            promoPrice: lot ? thousandth(lot.lotPrice / lot.count) : null,
            condition: { minQuantity: minQuantity && minQuantity > 1 ? minQuantity : null, description: lotText ?? `Offre par lot : ${label}` },
            validFrom,
            validTo,
          },
        ],
      };
    }
    case '':
    case 'Prix simple':
      return { price: shelf, promotions: [] };
    default:
      return { price: shelf, promotions: [{ type: 'UNKNOWN', label: `Offre non interprétée : ${label}`, validFrom, validTo }] };
  }
}

/** Prix payé en rayon sans condition : prix remisé d'une réduction immédiate, sinon prix normal. */
const shelfOf = (price: number, promotions: Promotion[]): number => promotions.find((x) => x.type === 'NEW_PRICE')?.promoPrice ?? price;

/** Ligne de catalogue -> modèle commun. `null` pour les lignes qui ne sont pas des produits (bandeaux, prix nuls). */
export function toNormalizedProduct(p: ProspectusProduct, meta: ProspectusMeta, storeCode: string, storeId: string, collectedAt: string): NormalizedProduct | null {
  const name = clean(p.name);
  const priced = pricingOf(p, meta);
  if (!name || !priced || /^SUR LES PRODUITS/i.test(name)) return null;
  const description = (p.description ?? '').trim();
  const q = quantityOf(name, description, shelfOf(priced.price, priced.promotions));
  const catalogUrl = `${PROSPECTUS_WEB}/catalog/${meta.code}/${storeCode}`;
  const ean = p.ean && /^\d{8,14}$/.test(p.ean) ? p.ean : null;
  return {
    collector: 'leclerc-prospectus',
    storeId,
    productId: ean ?? p.uid,
    ean,
    name,
    brand: clean(p.brand) || null,
    description: description ? description.replace(/\s*\n\s*/g, ' ') : null,
    category: clean(p.thematic) || null,
    quantity: q.quantity,
    unit: q.unit,
    packCount: q.packCount,
    packaging: clean(description.split('\n')[0]) || null,
    price: priced.price,
    currency: 'EUR',
    pricedBy: 'PACKAGE',
    promotions: priced.promotions,
    availability: 'UNKNOWN',
    productUrl: catalogUrl,
    imageUrl: p.images?.[0]?.url ?? null,
    source: {
      name: `Prospectus E.Leclerc ${clean(meta.shop?.name)} — ${clean(meta.catch_phrase) || clean(meta.name)}`,
      kind: 'MERCHANT_SITE',
      url: catalogUrl,
      observedAt: day(meta.updatedDate),
      proofType: 'CATALOGUE',
      reference: `leclerc-prospectus:${meta.code}:${storeCode}:${p.uid}`,
      validFrom: day(meta.start_date),
      validTo: day(meta.end_date),
    },
    collectedAt,
  };
}

/** Le même produit peut figurer dans plusieurs catalogues : on garde la ligne la moins chère en rayon. */
export function dedupeByProduct(products: NormalizedProduct[]): NormalizedProduct[] {
  const best = new Map<string, NormalizedProduct>();
  for (const p of products) {
    const current = best.get(p.productId);
    if (!current || shelfOf(p.price, p.promotions) < shelfOf(current.price, current.promotions)) best.set(p.productId, p);
  }
  return [...best.values()];
}
