import { config } from '../config/env';
import { NominatimLocator } from './nominatim.locator';
import { OverpassLocator } from './overpass.locator';
import { StoreLocator } from './types';

let locator: StoreLocator | null = null;

export function getStoreLocator(): StoreLocator {
  if (!locator) locator = config.storeLocator === 'overpass' ? new OverpassLocator() : new NominatimLocator();
  return locator;
}

/** Remplacement du localisateur (tests). */
export function setStoreLocator(value: StoreLocator | null): void {
  locator = value;
}
