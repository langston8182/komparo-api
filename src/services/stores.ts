import { catalogLinksFor } from '../collectors/registry';
import { config } from '../config/env';
import { ChainId } from '../domain/constants';
import { haversineKm, searchAreaKey } from '../domain/geo';
import { getStoreLocator } from '../locators';
import { StoreLocator, storeIdOf } from '../locators/types';
import { StoreModel } from '../models/store.model';
import { StoreSearchModel } from '../models/store-search.model';
import { Logger } from '../utils/logger';
import { HttpError } from '../utils/validation';

export interface StoreSearchInput {
  latitude: number;
  longitude: number;
  radiusKm: number;
  chains: ChainId[];
}

export interface StoreSearchOutput {
  stores: Array<{ doc: any; distanceKm: number }>;
  fromCache: boolean;
  truncated: boolean;
  warnings: string[];
}

/**
 * Magasins dans le rayon demandé. Les zones déjà explorées (par enseigne) sont servies depuis MongoDB ;
 * sinon OpenStreetMap est interrogé sur la zone arrondie, et les magasins et leurs catalogues sont enregistrés.
 */
export async function searchStores(input: StoreSearchInput, log: Logger, locator: StoreLocator = getStoreLocator()): Promise<StoreSearchOutput> {
  const area = searchAreaKey(input.latitude, input.longitude, input.radiusKm);
  const now = new Date();
  const fresh: any[] = await StoreSearchModel.find({ key: area.key, chain: { $in: input.chains }, expiresAt: { $gt: now } }).lean();
  const missing = input.chains.filter((c) => !fresh.some((f) => f.chain === c));
  const warnings: string[] = [];
  let truncated = fresh.some((f) => f.truncated);

  if (missing.length) {
    const started = Date.now();
    try {
      const found = await locator.findStores(area.lat, area.lon, area.radiusKm, missing);
      truncated ||= found.truncated;
      if (found.stores.length) {
        await StoreModel.bulkWrite(
          found.stores.map((s) => ({
            updateOne: {
              filter: { storeId: storeIdOf(s.chain, s.osm) },
              update: {
                $set: {
                  chain: s.chain,
                  name: s.name,
                  format: s.format,
                  osm: s.osm,
                  location: { type: 'Point', coordinates: [s.longitude, s.latitude] },
                  address: s.address,
                  website: s.website,
                  openingHours: s.openingHours,
                  catalogs: catalogLinksFor({ chain: s.chain, name: s.name, osm: s.osm, website: s.website }),
                  source: found.source,
                },
              },
              upsert: true,
            },
          })),
        );
      }
      const expiresAt = new Date(now.getTime() + config.storeSearchCacheDays * 86_400_000);
      await StoreSearchModel.bulkWrite(
        missing.map((chain) => ({
          updateOne: {
            filter: { key: area.key, chain },
            update: { $set: { storeCount: found.stores.filter((s) => s.chain === chain).length, truncated: found.truncated, source: found.source, expiresAt } },
            upsert: true,
          },
        })),
      );
      log.info('stores.located', { locator: locator.id, chains: missing, count: found.stores.length, truncated: found.truncated, durationMs: Date.now() - started });
    } catch (err: any) {
      log.warn('stores.locator_failed', { locator: locator.id, chains: missing, message: err?.message, durationMs: Date.now() - started });
      warnings.push(`Recherche OpenStreetMap indisponible pour : ${missing.join(', ')} (résultats possiblement incomplets)`);
    }
  }

  const docs: any[] = await StoreModel.find({
    chain: { $in: input.chains },
    location: { $geoWithin: { $centerSphere: [[input.longitude, input.latitude], input.radiusKm / 6378.1] } },
  }).lean();

  if (!docs.length && warnings.length) {
    throw new HttpError(503, 'Recherche de magasins momentanément indisponible, réessayer plus tard', { warnings });
  }
  if (truncated) warnings.push('La source a atteint sa limite de résultats : réduire le rayon pour une liste exhaustive');

  const stores = docs
    .map((doc) => ({ doc, distanceKm: Math.round(haversineKm(input.latitude, input.longitude, doc.location.coordinates[1], doc.location.coordinates[0]) * 100) / 100 }))
    .sort((a, b) => a.distanceKm - b.distanceKm || a.doc.storeId.localeCompare(b.doc.storeId));
  return { stores, fromCache: missing.length === 0, truncated, warnings };
}
