import { ChainId } from '../domain/constants';
import { CatalogLink, CollectorId, NormalizedProduct, ParsedQuery, SourceKind, StoreRef } from '../domain/types';
import { Logger } from '../utils/logger';

/** Informations d'un magasin physique utiles pour déterminer son catalogue. */
export interface StoreIdentity {
  chain: ChainId;
  name: string;
  osm: { type: 'node' | 'way' | 'relation'; id: number };
  website: string | null;
}

export interface CollectorContext {
  signal: AbortSignal;
  timeoutMs: number;
  log: Logger;
  now: Date;
  /** Mémoïsation partagée par les tâches d'une même comparaison (ex. recherche produit indépendante du magasin). */
  memo: Map<string, Promise<unknown>>;
}

export interface CollectorAvailability {
  status: 'AVAILABLE' | 'UNAVAILABLE';
  reason: string | null;
  /** Date du dernier test d'accès réel documenté. */
  testedAt: string | null;
}

/** Contrat commun de tous les collecteurs de prix. */
export interface ProductCollector {
  readonly id: CollectorId;
  readonly label: string;
  readonly kind: SourceKind;
  /** Enseignes couvertes (`all` : toute enseigne référencée dans OpenStreetMap). */
  readonly chains: ChainId[] | 'all';
  availability(): CollectorAvailability;
  /** Correspondance magasin physique -> catalogue ; `null` si le collecteur ne couvre pas ce magasin. */
  catalogFor(store: StoreIdentity): CatalogLink | null;
  /** Recherche des produits dans le catalogue du magasin. Ne doit jamais inventer de données. */
  search(store: StoreRef, query: ParsedQuery, ctx: CollectorContext): Promise<NormalizedProduct[]>;
}

/** Source volontairement non interrogée (accès bloqué, non autorisé ou non implémentable). */
export class CollectorUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CollectorUnavailableError';
  }
}
