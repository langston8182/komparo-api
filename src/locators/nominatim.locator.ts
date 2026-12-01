import { CHAINS, formatOf, identifyChain } from '../domain/chains';
import { ChainId } from '../domain/constants';
import { bboxAround, haversineKm } from '../domain/geo';
import { fetchJson } from '../utils/http';
import { DiscoveredStore, LocatorResult, StoreLocator } from './types';

const ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const LIMIT = 40;
const FOOD_TYPES = new Set(['supermarket', 'convenience', 'department_store', 'general']);

export interface NominatimPlace {
  osm_type: 'node' | 'way' | 'relation';
  osm_id: number;
  lat: string;
  lon: string;
  category: string;
  type: string;
  name: string;
  display_name: string;
  address?: Record<string, string>;
  extratags?: Record<string, string> | null;
}

/** Place Nominatim -> magasin, ou `null` si ce n'est pas un commerce alimentaire de l'enseigne. */
export function placeToStore(place: NominatimPlace, wanted: ChainId): DiscoveredStore | null {
  if (place.category !== 'shop' || !FOOD_TYPES.has(place.type)) return null;
  const tags = place.extratags ?? {};
  const chain = identifyChain({ wikidata: tags['brand:wikidata'], brand: tags.brand, name: place.name });
  if (chain !== wanted) return null;
  const a = place.address ?? {};
  const street = [a.house_number, a.road].filter(Boolean).join(' ') || null;
  const name = place.name || CHAINS[chain].label;
  return {
    chain,
    name,
    format: formatOf(chain, name),
    osm: { type: place.osm_type, id: Number(place.osm_id) },
    latitude: Number(place.lat),
    longitude: Number(place.lon),
    address: {
      street,
      postcode: a.postcode ?? null,
      city: a.city ?? a.town ?? a.village ?? a.municipality ?? null,
      display: place.display_name ?? null,
    },
    website: tags.website ?? tags['contact:website'] ?? null,
    openingHours: tags.opening_hours ?? null,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Recherche via Nominatim (OpenStreetMap). Politique d'usage : 1 requête/s maximum, User-Agent identifié,
 * résultats mis en cache (MongoDB, plusieurs jours). Une requête par bannière d'enseigne, limitée à la zone.
 */
export class NominatimLocator implements StoreLocator {
  readonly id = 'nominatim';

  constructor(private readonly spacingMs = 1100) {}

  async findStores(latitude: number, longitude: number, radiusKm: number, chains: ChainId[], signal?: AbortSignal): Promise<LocatorResult> {
    const box = bboxAround(latitude, longitude, radiusKm);
    const queries = chains.flatMap((chain) => CHAINS[chain].nominatimQueries.map((q) => ({ chain, q })));
    // Départs espacés d'au moins `spacingMs` (≤ 1 requête/s) sans attendre la fin de la précédente.
    const responses = await Promise.all(
      queries.map(async ({ chain, q }, i) => {
        if (i > 0) await sleep(i * this.spacingMs);
        const params = new URLSearchParams({
          q,
          format: 'jsonv2',
          viewbox: `${box.west},${box.north},${box.east},${box.south}`,
          bounded: '1',
          limit: String(LIMIT),
          extratags: '1',
          addressdetails: '1',
          'accept-language': 'fr',
        });
        const places = await fetchJson<NominatimPlace[]>(`${ENDPOINT}?${params}`, { timeoutMs: 8000, retries: 1, signal });
        return { chain, places };
      }),
    );
    const found = new Map<string, DiscoveredStore>();
    let truncated = false;
    for (const { chain, places } of responses) {
      if (places.length >= LIMIT) truncated = true;
      for (const place of places) {
        const store = placeToStore(place, chain);
        if (!store) continue;
        if (haversineKm(latitude, longitude, store.latitude, store.longitude) > radiusKm) continue;
        found.set(`${store.osm.type}/${store.osm.id}`, store);
      }
    }
    return { stores: [...found.values()], truncated, source: 'OpenStreetMap (Nominatim)' };
  }
}
