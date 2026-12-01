import { ChainId } from '../domain/constants';
import { CatalogLink, CollectorId, NormalizedProduct, ParsedQuery, StoreRef } from '../domain/types';
import { CollectorAvailability, CollectorUnavailableError, ProductCollector, StoreIdentity } from './types';

export interface AccessTestResult {
  testedAt: string;
  /** Résumé du test d'accès réel (codes HTTP, protection détectée). */
  finding: string;
}

export interface MerchantSiteConfig {
  id: CollectorId;
  label: string;
  chain: ChainId;
  /** URL testées par `npm run probe:sources` pour détecter un changement d'accessibilité. */
  probeUrls: string[];
  accessTest: AccessTestResult;
  /** Extrait l'identifiant marchand de l'URL du magasin (tag OSM `website`). */
  merchantIdFromWebsite: (website: string) => string | null;
}

/**
 * Collecteur d'un site marchand (Drive). Il identifie le catalogue du magasin à partir des données OSM,
 * mais n'effectue aucune requête tant que l'accès n'est pas possible sans contourner les protections du site :
 * la recherche renvoie alors explicitement `UNAVAILABLE` au lieu de simuler des prix.
 */
export class MerchantSiteCollector implements ProductCollector {
  readonly kind = 'MERCHANT_SITE' as const;
  readonly id: CollectorId;
  readonly label: string;
  readonly chains: ChainId[];

  constructor(readonly cfg: MerchantSiteConfig) {
    this.id = cfg.id;
    this.label = cfg.label;
    this.chains = [cfg.chain];
  }

  get probeUrls(): string[] {
    return this.cfg.probeUrls;
  }

  availability(): CollectorAvailability {
    return { status: 'UNAVAILABLE', reason: this.cfg.accessTest.finding, testedAt: this.cfg.accessTest.testedAt };
  }

  catalogFor(store: StoreIdentity): CatalogLink | null {
    if (store.chain !== this.cfg.chain) return null;
    const merchantId = store.website ? this.cfg.merchantIdFromWebsite(store.website) : null;
    return {
      collector: this.id,
      status: 'UNAVAILABLE',
      mapping: merchantId ? 'INFERRED' : 'UNRESOLVED',
      merchantId,
      url: store.website,
      reason: merchantId
        ? `Identifiant déduit du site du magasin (tag OSM), non vérifié : ${this.cfg.accessTest.finding}`
        : `Catalogue non identifié : ${this.cfg.accessTest.finding}`,
    };
  }

  async search(_store: StoreRef, _query: ParsedQuery): Promise<NormalizedProduct[]> {
    throw new CollectorUnavailableError(this.cfg.accessTest.finding);
  }
}
