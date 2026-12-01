/** Sous-ensemble des réponses de l'API Open Prices (https://prices.openfoodfacts.org/api/docs). */
export interface OpenPricesPage<T> {
  items: T[];
  page: number;
  pages: number;
  size: number;
  total: number;
}

export interface OpenPricesProduct {
  id: number;
  code: string;
  product_name: string | null;
  brands: string | null;
  quantity: string | null;
  product_quantity: number | null;
  product_quantity_unit: string | null;
  categories_tags?: string[] | null;
  image_url: string | null;
  price_count?: number;
}

export interface OpenPricesPrice {
  id: number;
  type: 'PRODUCT' | 'CATEGORY';
  product_code: string | null;
  product: OpenPricesProduct | null;
  category_tag: string | null;
  price: number;
  price_is_discounted: boolean;
  price_without_discount: number | null;
  discount_type: 'QUANTITY' | 'SALE' | 'SEASONAL' | 'LOYALTY_PROGRAM' | 'EXPIRES_SOON' | 'PICK_IT_YOURSELF' | 'SECOND_HAND' | 'OTHER' | null;
  price_per: 'UNIT' | 'KILOGRAM' | 'LITER' | null;
  currency: string;
  date: string;
  location_osm_id: number | null;
  location_osm_type: 'NODE' | 'WAY' | 'RELATION' | null;
  proof?: { type?: string | null } | null;
}
