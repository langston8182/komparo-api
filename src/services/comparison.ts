import { randomUUID } from 'node:crypto';
import { refineQuery } from '../ai';
import { COLLECTORS } from '../collectors/registry';
import { ResultCache, runCollectors, SourceReport } from '../collectors/runner';
import { ProductCollector } from '../collectors/types';
import { config } from '../config/env';
import { productAttributes } from '../domain/attributes';
import { SortKey } from '../domain/constants';
import { classifyProduct } from '../domain/matching';
import { NormalizedPrice, normalizePrice } from '../domain/pricing';
import { evaluatePromotions } from '../domain/promotions';
import { parseQuery } from '../domain/query';
import { CheapestDecision, findCheapest, sortResults } from '../domain/ranking';
import { MatchResult, NormalizedProduct, ParsedQuery } from '../domain/types';
import { measureLabel, measureOf } from '../domain/units';
import { storeToDto, storeToRef } from '../mappers';
import { StoreModel } from '../models/store.model';
import { Logger } from '../utils/logger';
import { HttpError } from '../utils/validation';
import { receiptOffers } from './receipts';

export interface CompareInput {
  query: string;
  storeIds: string[];
  sortBy: SortKey;
  forceRefresh: boolean;
  includeNotComparable: boolean;
  /** Utilisateur appelant : ajoute les prix de ses propres tickets de caisse (jamais ceux des autres). */
  userId?: string;
}

export interface CompareDeps {
  log: Logger;
  cache: ResultCache | null;
  collectors?: ProductCollector[];
  now?: Date;
}

const DAY_MS = 86_400_000;

function normalizedOf(product: NormalizedProduct, price: number): NormalizedPrice | null {
  switch (product.pricedBy) {
    case 'KILOGRAM':
      return { value: price, measure: 'PER_KG' };
    case 'LITER':
      return { value: price, measure: 'PER_L' };
    case 'UNIT':
      return { value: price, measure: 'PER_UNIT' };
    default:
      return normalizePrice(price, product.quantity, product.unit);
  }
}

const withLabel = (n: NormalizedPrice | null) => (n ? { ...n, label: measureLabel(n.measure) } : null);

export type QualityFlag = 'IMPLAUSIBLE_UNIT_PRICE' | 'UNKNOWN_QUANTITY' | 'STALE_PRICE';

/** Contrôles de vraisemblance : signalent une donnée source douteuse sans jamais la corriger. */
export function qualityFlags(query: ParsedQuery, match: MatchResult, normalized: NormalizedPrice | null, stale: boolean): QualityFlag[] {
  const flags: QualityFlag[] = [];
  if (!normalized) flags.push('UNKNOWN_QUANTITY');
  const range = query.category?.plausibleRange;
  if (range && normalized && match.level !== 'NOT_COMPARABLE' && normalized.measure === measureOf(query.category!.unitFamily)) {
    if (normalized.value < range[0] || normalized.value > range[1]) flags.push('IMPLAUSIBLE_UNIT_PRICE');
  }
  if (stale) flags.push('STALE_PRICE');
  return flags;
}

export function buildResult(product: NormalizedProduct, query: ParsedQuery, now: Date) {
  const match: MatchResult = classifyProduct(query, product);
  const evaluation = evaluatePromotions(product.price, product.promotions, now);
  const normalized = normalizedOf(product, evaluation.effectivePrice);
  const observed = product.source.observedAt ? Date.parse(product.source.observedAt) : NaN;
  const ageDays = Number.isFinite(observed) ? Math.max(0, Math.floor((now.getTime() - observed) / DAY_MS)) : null;
  const stale = ageDays !== null && ageDays > config.stalePriceDays;
  const flags = qualityFlags(query, match, normalized, stale);
  return {
    resultId: `${product.storeId}:${product.collector}:${product.productId}`,
    storeId: product.storeId,
    collector: product.collector,
    productId: product.productId,
    ean: product.ean,
    name: product.name,
    brand: product.brand,
    description: product.description,
    category: product.category,
    attributes: productAttributes(product.name, query.category),
    quantity: product.quantity,
    unit: product.unit,
    packCount: product.packCount,
    packaging: product.packaging,
    price: {
      regular: product.price,
      effective: evaluation.effectivePrice,
      currency: product.currency,
      pricedBy: product.pricedBy,
      normalized: withLabel(normalized),
      regularNormalized: withLabel(normalizedOf(product, product.price)),
    },
    promotions: product.promotions.map((p) => {
      const skipped = evaluation.notApplied.find((n) => n.promotion === p);
      return { ...p, applied: evaluation.applied === p, notAppliedReason: skipped?.reason ?? null };
    }),
    match,
    availability: product.availability,
    productUrl: product.productUrl,
    imageUrl: product.imageUrl,
    source: { ...product.source, collectedAt: product.collectedAt, ageDays, stale },
    quality: { flags },
    // Champs de classement (Rankable)
    matchLevel: match.level,
    matchScore: match.score,
    packagePrice: product.pricedBy === 'PACKAGE' ? evaluation.effectivePrice : null,
    normalized,
    excludedFromCheapest: flags.includes('IMPLAUSIBLE_UNIT_PRICE'),
  };
}

type Result = ReturnType<typeof buildResult>;

function identicalGroups(results: Result[]) {
  const byEan = new Map<string, Result[]>();
  for (const r of results) if (r.ean && r.matchLevel !== 'NOT_COMPARABLE') byEan.set(r.ean, [...(byEan.get(r.ean) ?? []), r]);
  return [...byEan.entries()]
    .filter(([, items]) => new Set(items.map((i) => i.storeId)).size > 1)
    .map(([ean, items]) => {
      const prices = items.map((i) => i.price.effective);
      return { ean, name: items[0].name, resultIds: items.map((i) => i.resultId), storeIds: [...new Set(items.map((i) => i.storeId))], minPrice: Math.min(...prices), maxPrice: Math.max(...prices) };
    });
}

function explainCheapest(decision: CheapestDecision | null, results: Result[]) {
  if (!decision) return null;
  const r = results.find((x) => x.resultId === decision.resultId)!;
  return {
    ...decision,
    explanation:
      `Prix ${measureLabel(decision.measure)} le plus bas (${decision.value.toFixed(2)}) parmi ${decision.criteria.candidates} produit(s) ` +
      `${decision.criteria.matchLevels.join('/')} vendus au ${decision.measure === 'PER_KG' ? 'poids' : decision.measure === 'PER_L' ? 'volume' : "nombre d'unités"}, ` +
      `réductions immédiates uniquement ; prix constaté le ${r.source.observedAt ?? 'inconnu'} (${r.source.name}).`,
  };
}

const LIMITATIONS = [
  'Les prix Open Prices sont des relevés participatifs datés (ticket ou étiquette) : vérifier `source.observedAt` et `source.stale`.',
  "Les prospectus E.Leclerc (leclerc-prospectus) ne contiennent que les produits des catalogues en cours (promotions et mises en avant), valables sur la période `source.validFrom`/`validTo` : ce n'est pas l'intégralité du rayon.",
  'Les catalogues Drive E.Leclerc, Carrefour et Super U ne sont pas interrogés (accès automatisé bloqué par les sites) : leurs sources sont signalées UNAVAILABLE.',
  'Les prix « Ticket de caisse » (collector receipt) sont vos propres achats, visibles de vous seul : ce sont des prix payés à la date du ticket (`source.observedAt`), pas des prix actuels.',
  'Les promotions conditionnelles, fidélité ou de validité inconnue ne sont jamais appliquées au prix effectif.',
  'Un prix unitaire invraisemblable pour la catégorie (quantité source probablement erronée) est signalé (`quality.flags`) et exclu du calcul du moins cher.',
];

/** Comparaison d'un produit dans plusieurs magasins : collecte parallèle, normalisation, correspondance, classement. */
export async function compareProducts(input: CompareInput, deps: CompareDeps) {
  const now = deps.now ?? new Date();
  const searchId = randomUUID();
  const log = deps.log.child({ searchId });
  const collectors = deps.collectors ?? COLLECTORS;

  const query = await refineQuery(parseQuery(input.query), log);
  const docs: any[] = await StoreModel.find({ storeId: { $in: input.storeIds } }).lean();
  if (!docs.length) throw new HttpError(404, 'Aucun magasin connu parmi storeIds (rechercher d\'abord via GET /v1/stores)', { storeIds: input.storeIds });
  const known = new Set(docs.map((d) => d.storeId));
  const unknownStores = input.storeIds.filter((id) => !known.has(id));
  const ordered = input.storeIds.filter((id) => known.has(id)).map((id) => docs.find((d) => d.storeId === id)!);

  const tasks = ordered.flatMap((doc) => {
    const store = storeToRef(doc);
    return collectors.filter((c) => c.chains === 'all' || c.chains.includes(store.chain)).map((collector) => ({ store, collector }));
  });
  log.info('comparison.started', { query: query.normalized, category: query.category?.id ?? null, stores: ordered.length, tasks: tasks.length, forceRefresh: input.forceRefresh });

  const { products, reports } = await runCollectors(tasks, query, {
    timeoutMs: config.collectorTimeoutMs,
    deadlineMs: config.comparisonDeadlineMs,
    forceRefresh: input.forceRefresh,
    cache: deps.cache,
    log,
    now,
  });

  const ownReceipts = input.userId ? await receiptOffers(input.userId, [...known], now) : [];
  const all = [...products, ...ownReceipts].map((p) => buildResult(p, query, now));
  const kept = input.includeNotComparable ? all : all.filter((r) => r.matchLevel !== 'NOT_COMPARABLE');
  const sorted = sortResults(kept, input.sortBy);
  const cheapest = explainCheapest(findCheapest(sorted), sorted);

  const failures = reports.filter((r) => r.status === 'TIMEOUT' || r.status === 'ERROR' || r.status === 'UNAVAILABLE');
  const errors = [
    ...unknownStores.map((storeId) => ({ storeId, collector: null as string | null, code: 'UNKNOWN_STORE', message: 'Magasin inconnu (rechercher d\'abord via GET /v1/stores)' })),
    ...failures.map((r: SourceReport) => ({ storeId: r.storeId, collector: r.collector as string | null, code: r.status, message: r.message })),
  ];
  log.info('comparison.done', {
    results: sorted.length,
    excluded: all.length - kept.length,
    partial: errors.length > 0,
    sources: Object.fromEntries(['OK', 'EMPTY', 'UNAVAILABLE', 'TIMEOUT', 'ERROR'].map((s) => [s, reports.filter((r) => r.status === s).length])),
  });

  return {
    searchId,
    generatedAt: now.toISOString(),
    query: {
      raw: query.raw,
      normalized: query.normalized,
      ean: query.ean,
      tokens: query.tokens,
      category: query.category ? { id: query.category.id, label: query.category.label } : null,
      attributes: query.attributes,
      interpretedBy: query.interpretedBy,
    },
    sortBy: input.sortBy,
    stores: ordered.map((d) => storeToDto(d)),
    sources: reports,
    results: sorted.map(({ matchLevel: _l, matchScore: _s, packagePrice: _p, normalized: _n, excludedFromCheapest: _x, ...rest }, i) => ({ rank: i + 1, ...rest })),
    cheapest,
    identicalGroups: identicalGroups(sorted),
    summary: {
      resultCount: sorted.length,
      equivalentCount: sorted.filter((r) => r.matchLevel === 'IDENTICAL' || r.matchLevel === 'EQUIVALENT').length,
      similarCount: sorted.filter((r) => r.matchLevel === 'SIMILAR').length,
      notComparableExcluded: all.length - kept.length,
    },
    partial: errors.length > 0,
    errors,
    limitations: LIMITATIONS,
  };
}
