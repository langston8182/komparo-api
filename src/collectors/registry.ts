import { CatalogLink, CollectorId } from '../domain/types';
import { carrefourCollector } from './carrefour/carrefour.collector';
import { leclercCollector } from './leclerc/leclerc.collector';
import { leclercProspectusCollector } from './leclerc/prospectus.collector';
import { openPricesCollector } from './open-prices/open-prices.collector';
import { superUCollector } from './superu/superu.collector';
import { ProductCollector, StoreIdentity } from './types';

/**
 * Collecteurs enregistrés. Ajouter une enseigne = ajouter son collecteur ici (et sa définition dans
 * `domain/chains.ts`) ; le moteur de comparaison n'a pas à être modifié.
 */
export const COLLECTORS: ProductCollector[] = [openPricesCollector, leclercProspectusCollector, leclercCollector, carrefourCollector, superUCollector];

export function collectorById(id: CollectorId): ProductCollector | undefined {
  return COLLECTORS.find((c) => c.id === id);
}

/** Catalogues associés à un magasin physique (un par collecteur qui le couvre). */
export function catalogLinksFor(store: StoreIdentity, collectors: ProductCollector[] = COLLECTORS): CatalogLink[] {
  return collectors
    .filter((c) => c.chains === 'all' || c.chains.includes(store.chain))
    .map((c) => c.catalogFor(store))
    .filter((link): link is CatalogLink => link !== null);
}
