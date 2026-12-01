import { Schema, model, models } from 'mongoose';

export interface IStoreSearch {
  key: string;
  chain: string;
  storeCount: number;
  truncated: boolean;
  source: string;
  expiresAt: Date;
}

/** Zones déjà explorées par enseigne (évite de réinterroger OpenStreetMap). Purge automatique (TTL). */
const StoreSearchSchema = new Schema<IStoreSearch>(
  {
    key: { type: String, required: true },
    chain: { type: String, required: true },
    storeCount: { type: Number, required: true },
    truncated: { type: Boolean, default: false },
    source: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: 'store_searches' },
);

StoreSearchSchema.index({ key: 1, chain: 1 }, { unique: true });
StoreSearchSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const StoreSearchModel = models.StoreSearch || model<IStoreSearch>('StoreSearch', StoreSearchSchema);
