import { ChainId } from '../domain/constants';

export interface DiscoveredStore {
  chain: ChainId;
  name: string;
  format: string;
  osm: { type: 'node' | 'way' | 'relation'; id: number };
  latitude: number;
  longitude: number;
  address: { street: string | null; postcode: string | null; city: string | null; display: string | null };
  website: string | null;
  openingHours: string | null;
}

export interface LocatorResult {
  stores: DiscoveredStore[];
  /** Vrai si une requête a atteint la limite de résultats de la source (liste possiblement incomplète). */
  truncated: boolean;
  source: string;
}

export interface StoreLocator {
  readonly id: string;
  findStores(latitude: number, longitude: number, radiusKm: number, chains: ChainId[], signal?: AbortSignal): Promise<LocatorResult>;
}

export function storeIdOf(chain: ChainId, osm: DiscoveredStore['osm']): string {
  return `${chain}-${osm.type[0]}${osm.id}`;
}
