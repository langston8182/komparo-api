import { Schema, model, models } from 'mongoose';
import { NormalizedProduct } from '../domain/types';

export interface ISearchCache {
  key: string;
  collector: string;
  storeId: string;
  query: string;
  products: NormalizedProduct[];
  collectedAt: Date;
  expiresAt: Date;
}

/**
 * Résultats temporaires par (collecteur, magasin exact, requête normalisée). Taille bornée
 * (nombre de produits limité par entrée) et purge automatique par index TTL.
 */
const SearchCacheSchema = new Schema<ISearchCache>(
  {
    key: { type: String, required: true, unique: true },
    collector: { type: String, required: true },
    storeId: { type: String, required: true },
    query: { type: String, required: true, maxlength: 200 },
    products: { type: Schema.Types.Mixed, default: [] },
    collectedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'search_cache', minimize: false },
);

SearchCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SearchCacheModel = models.SearchCache || model<ISearchCache>('SearchCache', SearchCacheSchema);
