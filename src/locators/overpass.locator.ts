import { CHAINS, formatOf, identifyChain } from '../domain/chains';
import { ChainId } from '../domain/constants';
import { haversineKm } from '../domain/geo';
import { fetchJson } from '../utils/http';
import { DiscoveredStore, LocatorResult, StoreLocator } from './types';

const ENDPOINT = 'https://overpass-api.de/api/interpreter';

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export function elementToStore(el: OverpassElement, chains: ChainId[]): DiscoveredStore | null {
  const tags = el.tags ?? {};
  const chain = identifyChain({ wikidata: tags['brand:wikidata'], brand: tags.brand, name: tags.name });
  if (!chain || !chains.includes(chain)) return null;
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (lat === undefined || lon === undefined) return null;
  const name = tags.name ?? CHAINS[chain].label;
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ') || null;
  return {
    chain,
    name,
    format: formatOf(chain, name),
    osm: { type: el.type, id: el.id },
    latitude: lat,
    longitude: lon,
    address: { street, postcode: tags['addr:postcode'] ?? null, city: tags['addr:city'] ?? null, display: null },
    website: tags.website ?? tags['contact:website'] ?? null,
    openingHours: tags.opening_hours ?? null,
  };
}

/**
 * Recherche via Overpass API. Plus exhaustive que Nominatim, mais le serveur public est souvent saturé
 * (502, réponses > 30 s constatées le 2026-11-30) : option à réserver à une instance dédiée (`OVERPASS_URL`).
 */
export class OverpassLocator implements StoreLocator {
  readonly id = 'overpass';

  async findStores(latitude: number, longitude: number, radiusKm: number, chains: ChainId[], signal?: AbortSignal): Promise<LocatorResult> {
    const radiusM = Math.round(radiusKm * 1000);
    const query = `[out:json][timeout:20];nwr["shop"~"^(supermarket|convenience)$"]["name"](around:${radiusM},${latitude},${longitude});out center tags;`;
    const res = await fetchJson<{ elements: OverpassElement[] }>(process.env.OVERPASS_URL || ENDPOINT, {
      method: 'POST',
      body: new URLSearchParams({ data: query }).toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeoutMs: 22_000,
      retries: 0,
      signal,
    });
    const stores = res.elements
      .map((el) => elementToStore(el, chains))
      .filter((s): s is DiscoveredStore => !!s && haversineKm(latitude, longitude, s.latitude, s.longitude) <= radiusKm);
    return { stores, truncated: false, source: 'OpenStreetMap (Overpass API)' };
  }
}
