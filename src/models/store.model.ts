import { Schema, model, models } from 'mongoose';
import { CHAIN_IDS } from '../domain/constants';
import { CatalogLink } from '../domain/types';

export interface IStore {
  storeId: string;
  chain: string;
  name: string;
  format: string;
  osm: { type: 'node' | 'way' | 'relation'; id: number };
  location: { type: 'Point'; coordinates: [number, number] };
  address: { street: string | null; postcode: string | null; city: string | null; display: string | null };
  website: string | null;
  openingHours: string | null;
  catalogs: CatalogLink[];
  source: string;
  createdAt: Date;
  updatedAt: Date;
}

const CatalogSchema = new Schema<CatalogLink>(
  {
    collector: { type: String, required: true },
    status: { type: String, enum: ['AVAILABLE', 'UNAVAILABLE'], required: true },
    mapping: { type: String, enum: ['EXACT', 'SHARED', 'INFERRED', 'UNRESOLVED'], required: true },
    merchantId: { type: String, default: null },
    url: { type: String, default: null },
    reason: { type: String, default: null },
  },
  { _id: false },
);

/** Magasins identifiés (données relativement stables, réutilisées entre recherches). */
const StoreSchema = new Schema<IStore>(
  {
    storeId: { type: String, required: true, unique: true },
    chain: { type: String, enum: CHAIN_IDS, required: true },
    name: { type: String, required: true, maxlength: 200 },
    format: { type: String, required: true },
    osm: {
      type: { type: String, enum: ['node', 'way', 'relation'], required: true },
      id: { type: Number, required: true },
    },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true },
    },
    address: {
      street: { type: String, default: null },
      postcode: { type: String, default: null },
      city: { type: String, default: null },
      display: { type: String, default: null },
    },
    website: { type: String, default: null },
    openingHours: { type: String, default: null },
    catalogs: { type: [CatalogSchema], default: [] },
    source: { type: String, required: true },
  },
  { timestamps: true, collection: 'stores' },
);

StoreSchema.index({ location: '2dsphere', chain: 1 });

export const StoreModel = models.Store || model<IStore>('Store', StoreSchema);
