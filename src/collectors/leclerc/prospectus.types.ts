/** Sous-ensemble des réponses de l'API des catalogues promotionnels E.Leclerc (nos-catalogues-promos-v2-api.e.leclerc). */
export interface ProspectusMeta {
  uid: string;
  code: string;
  name: string;
  catch_phrase: string | null;
  start_date: string;
  end_date: string;
  updatedDate: string;
  documentUid: string;
  /** Un code d'activité par format de magasin : `101-1` = hypermarché. */
  activities: string[] | null;
  is_food: boolean;
  shop: { name: string };
}

export interface ProspectusProduct {
  uid: string;
  name: string;
  brand: string | null;
  description: string | null;
  /** Prix en rayon pendant le catalogue (déjà remisé pour `BRII`, prix normal pour `TEL` et les lots). */
  price: string;
  /** Prix habituel barré (`BRII`, « prix simple barré »). Vide ou « 0.00 » si absent. */
  priceWithoutDiscount: string | null;
  /** Prix après remise sur la carte E.Leclerc (`TEL`). */
  priceWithTEL: string | null;
  discountAmount: string | null;
  discountUnit: 'PERCENT' | 'EURO' | '' | null;
  discountLabel: string | null;
  offertX: string | null;
  offertY: string | null;
  discountPriceQty: string | null;
  ean: string | null;
  thematic: string | null;
  images?: Array<{ url?: string }> | null;
}
