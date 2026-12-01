import { Schema, model, models } from 'mongoose';
import { CHAIN_IDS, MAX_RADIUS_KM, SORT_OPTIONS } from '../domain/constants';

export interface IPreferences {
  userId: string;
  chains: string[];
  radiusKm: number;
  favoriteStoreIds: string[];
  sortBy: string;
}

const PreferencesSchema = new Schema<IPreferences>(
  {
    userId: { type: String, required: true, unique: true },
    chains: { type: [String], enum: CHAIN_IDS, default: () => [...CHAIN_IDS] },
    radiusKm: { type: Number, min: 1, max: MAX_RADIUS_KM, default: 10 },
    favoriteStoreIds: { type: [String], default: [] },
    sortBy: { type: String, enum: SORT_OPTIONS, default: 'NORMALIZED_PRICE' },
  },
  { timestamps: true, collection: 'preferences' },
);

export const PreferencesModel = models.Preferences || model<IPreferences>('Preferences', PreferencesSchema);
