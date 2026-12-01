import { CHAINS } from '../domain/chains';
import { ChainId } from '../domain/constants';
import { CatalogLink, StoreRef } from '../domain/types';

const iso = (d?: Date) => (d ? new Date(d).toISOString() : undefined);

export function storeToDto(doc: any, distanceKm?: number) {
  return {
    storeId: doc.storeId,
    chain: doc.chain,
    chainLabel: CHAINS[doc.chain as ChainId]?.label ?? doc.chain,
    name: doc.name,
    format: doc.format,
    address: doc.address,
    latitude: doc.location.coordinates[1],
    longitude: doc.location.coordinates[0],
    ...(distanceKm !== undefined ? { distanceKm } : {}),
    website: doc.website ?? null,
    openingHours: doc.openingHours ?? null,
    osm: { type: doc.osm.type, id: doc.osm.id, url: `https://www.openstreetmap.org/${doc.osm.type}/${doc.osm.id}` },
    catalogs: (doc.catalogs ?? []).map((c: CatalogLink) => ({
      collector: c.collector,
      status: c.status,
      mapping: c.mapping,
      merchantId: c.merchantId ?? null,
      url: c.url ?? null,
      reason: c.reason ?? null,
    })),
    /** Vrai si au moins une source de prix est interrogeable pour ce magasin. */
    priceLookupAvailable: (doc.catalogs ?? []).some((c: CatalogLink) => c.status === 'AVAILABLE'),
    source: doc.source,
    updatedAt: iso(doc.updatedAt),
  };
}

export function storeToRef(doc: any): StoreRef {
  return { storeId: doc.storeId, chain: doc.chain, name: doc.name, osm: doc.osm, website: doc.website ?? null, catalogs: doc.catalogs ?? [] };
}

export function preferencesToDto(doc: any) {
  return {
    chains: doc.chains ?? [],
    radiusKm: doc.radiusKm,
    favoriteStoreIds: doc.favoriteStoreIds ?? [],
    sortBy: doc.sortBy,
  };
}
