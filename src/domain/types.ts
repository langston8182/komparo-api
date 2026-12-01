import { ChainId, MatchLevel } from './constants';

export type BaseUnit = 'g' | 'ml' | 'unit';
export type Measure = 'PER_KG' | 'PER_L' | 'PER_UNIT';

export interface Quantity {
  /** Quantité totale exprimée dans l'unité de base (g, ml ou unité). */
  value: number;
  unit: BaseUnit;
  /** Nombre d'éléments d'un lot (`4 x 125 g` -> 4). */
  packCount?: number;
}

export type AttributeValue = string | number | boolean;
export type ProductAttributes = Record<string, AttributeValue>;

export const PROMOTION_TYPES = ['PERCENT_OFF', 'AMOUNT_OFF', 'NEW_PRICE', 'CONDITIONAL', 'LOYALTY', 'UNKNOWN'] as const;
export type PromotionType = (typeof PROMOTION_TYPES)[number];

export interface Promotion {
  type: PromotionType;
  label: string;
  percent?: number | null;
  amount?: number | null;
  /** Prix promotionnel connu (NEW_PRICE, ou prix obtenu sous condition/fidélité). */
  promoPrice?: number | null;
  /** Condition d'obtention (lot, quantité minimale…). Une promotion conditionnelle n'est jamais appliquée d'office. */
  condition?: { minQuantity?: number | null; description: string } | null;
  loyaltyProgram?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  /** Date à laquelle la promotion a été constatée quand sa période de validité est inconnue. */
  observedOn?: string | null;
}

export type CollectorId = 'open-prices' | 'leclerc-prospectus' | 'leclerc-drive' | 'carrefour-drive' | 'superu-drive' | 'receipt';

export type SourceKind = 'CROWDSOURCED' | 'MERCHANT_SITE' | 'PERSONAL_RECEIPT';

export interface PriceSource {
  name: string;
  kind: SourceKind;
  /** Page publique permettant de vérifier le prix. */
  url: string | null;
  /** Date à laquelle le prix a été constaté (≠ date de collecte pour les sources participatives). */
  observedAt: string | null;
  proofType?: string | null;
  reference: string;
  /** Période de validité du prix quand la source la publie (prospectus). */
  validFrom?: string | null;
  validTo?: string | null;
}

/** Modèle commun, indépendant des enseignes, produit par tous les collecteurs. */
export interface NormalizedProduct {
  collector: CollectorId;
  storeId: string;
  productId: string;
  ean: string | null;
  name: string;
  brand: string | null;
  description: string | null;
  category: string | null;
  quantity: number | null;
  unit: BaseUnit | null;
  packCount: number | null;
  packaging: string | null;
  /** Prix public constaté (hors promotions conditionnelles ou fidélité). */
  price: number;
  currency: string;
  /** `PACKAGE` : prix du conditionnement ; sinon prix au poids, au volume ou à la pièce. */
  pricedBy: 'PACKAGE' | 'KILOGRAM' | 'LITER' | 'UNIT';
  promotions: Promotion[];
  availability: 'IN_STOCK' | 'OUT_OF_STOCK' | 'UNKNOWN';
  productUrl: string | null;
  imageUrl: string | null;
  source: PriceSource;
  collectedAt: string;
}

export interface CategoryDef {
  id: string;
  label: string;
  /** Chaque alternative est une liste de racines devant toutes être présentes. */
  keywords: string[][];
  /** Racines signalant un autre produit (plat préparé, dérivé…) : non comparable. */
  excludes: string[];
  unitFamily: BaseUnit;
  /** Attributs déterminants pour l'équivalence. */
  critical: string[];
  /** Valeurs implicites d'un produit de la catégorie (ex. un « steak haché » est du bœuf). */
  productDefaults?: ProductAttributes;
  /** Un pourcentage nu (`5%`) désigne la matière grasse. */
  bareFatPercent?: boolean;
  /** Termes de recherche plein texte (avec accents) pour les sources externes. */
  searchTerms: string[];
  /** Fourchette vraisemblable du prix normalisé (€/kg, €/L ou €/unité) : hors fourchette, la quantité source est douteuse. */
  plausibleRange?: [number, number];
}

export interface ParsedQuery {
  raw: string;
  normalized: string;
  tokens: string[];
  ean: string | null;
  category: CategoryDef | null;
  attributes: ProductAttributes;
  searchTerms: string[];
  interpretedBy: 'RULES' | 'AI';
}

export interface MatchResult {
  level: MatchLevel;
  score: number;
  checked: string[];
  mismatched: string[];
  unknown: string[];
  reason?: string;
}

export interface StoreRef {
  storeId: string;
  chain: ChainId;
  name: string;
  osm: { type: 'node' | 'way' | 'relation'; id: number };
  /** Site du magasin (tag OSM `website`), utile aux collecteurs qui en déduisent l'identifiant du catalogue. */
  website?: string | null;
  catalogs: CatalogLink[];
}

export type CatalogMapping = 'EXACT' | 'SHARED' | 'INFERRED' | 'UNRESOLVED';
export type CatalogStatus = 'AVAILABLE' | 'UNAVAILABLE';

export interface CatalogLink {
  collector: CollectorId;
  status: CatalogStatus;
  /** Fiabilité de la correspondance magasin physique -> catalogue. */
  mapping: CatalogMapping;
  merchantId: string | null;
  url: string | null;
  reason: string | null;
}
