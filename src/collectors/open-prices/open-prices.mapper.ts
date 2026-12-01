import { NormalizedProduct, Promotion } from '../../domain/types';
import { parseQuantity, quantityFromValue } from '../../domain/units';
import { decodeHtmlEntities } from '../../utils/text';
import { OpenPricesPrice } from './open-prices.types';

export const OPEN_PRICES_WEB = 'https://prices.openfoodfacts.org';

const DISCOUNT_LABELS: Record<string, string> = {
  SALE: 'Promotion',
  SEASONAL: 'Promotion saisonnière',
  EXPIRES_SOON: 'Date courte',
  PICK_IT_YOURSELF: 'Cueillette',
  OTHER: 'Réduction',
};

/**
 * Prix public et promotions d'un relevé. Un relevé remisé indique le prix payé (`price`) et le prix
 * habituel (`price_without_discount`) : le prix public retenu est le prix habituel, la remise est une
 * promotion constatée à une date donnée (validité inconnue), jamais appliquée d'office.
 */
export function pricingOf(p: OpenPricesPrice): { price: number; promotions: Promotion[] } {
  if (!p.price_is_discounted) return { price: p.price, promotions: [] };
  const regular = p.price_without_discount;
  if (regular === null || !(regular > p.price)) {
    return {
      price: p.price,
      promotions: [{ type: 'UNKNOWN', label: 'Prix constaté remisé, prix habituel inconnu', promoPrice: p.price, observedOn: p.date }],
    };
  }
  if (p.discount_type === 'LOYALTY_PROGRAM') {
    return { price: regular, promotions: [{ type: 'LOYALTY', label: 'Prix carte de fidélité', promoPrice: p.price, loyaltyProgram: null, observedOn: p.date }] };
  }
  if (p.discount_type === 'QUANTITY') {
    return {
      price: regular,
      promotions: [{ type: 'CONDITIONAL', label: 'Remise par quantité', promoPrice: p.price, condition: { description: 'Achat de plusieurs unités (conditions exactes non précisées)' }, observedOn: p.date }],
    };
  }
  return {
    price: regular,
    promotions: [{ type: 'NEW_PRICE', label: DISCOUNT_LABELS[p.discount_type ?? 'OTHER'] ?? 'Réduction', promoPrice: p.price, observedOn: p.date }],
  };
}

const PRICED_BY = { KILOGRAM: 'KILOGRAM', LITER: 'LITER', UNIT: 'UNIT' } as const;

/** Relevé Open Prices -> modèle commun. `null` pour les relevés sans produit identifié. */
export function toNormalizedProduct(p: OpenPricesPrice, storeId: string, collectedAt: string): NormalizedProduct | null {
  const product = p.product;
  if (p.type !== 'PRODUCT' || !product?.code || !product.product_name) return null;
  const name = decodeHtmlEntities(product.product_name).trim();
  const quantity =
    quantityFromValue(product.product_quantity, product.product_quantity_unit) ?? parseQuantity(product.quantity) ?? parseQuantity(name);
  const { price, promotions } = pricingOf(p);
  const brand = product.brands ? decodeHtmlEntities(product.brands.split(',')[0]).trim() || null : null;
  const pricedBy = p.price_per ? PRICED_BY[p.price_per] : 'PACKAGE';
  return {
    collector: 'open-prices',
    storeId,
    productId: product.code,
    ean: /^\d{8,14}$/.test(product.code) ? product.code : null,
    name,
    brand,
    description: null,
    category: product.categories_tags?.length ? product.categories_tags[product.categories_tags.length - 1] : null,
    quantity: quantity?.value ?? null,
    unit: quantity?.unit ?? null,
    packCount: quantity?.packCount ?? null,
    packaging: product.quantity ?? null,
    price,
    currency: p.currency,
    pricedBy,
    promotions,
    availability: 'UNKNOWN',
    productUrl: `https://world.openfoodfacts.org/product/${product.code}`,
    imageUrl: product.image_url ?? null,
    source: {
      name: 'Open Prices (Open Food Facts)',
      kind: 'CROWDSOURCED',
      url: `${OPEN_PRICES_WEB}/prices/${p.id}`,
      observedAt: p.date,
      proofType: p.proof?.type ?? null,
      reference: `open-prices:price:${p.id}`,
    },
    collectedAt,
  };
}
