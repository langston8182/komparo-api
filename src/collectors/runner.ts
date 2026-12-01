import { MAX_RESULTS_PER_SOURCE } from '../domain/constants';
import { CollectorId, NormalizedProduct, ParsedQuery, StoreRef } from '../domain/types';
import { HttpRequestError } from '../utils/http';
import { Logger } from '../utils/logger';
import { CollectorUnavailableError, ProductCollector } from './types';

export type SourceStatus = 'OK' | 'EMPTY' | 'UNAVAILABLE' | 'TIMEOUT' | 'ERROR';

export interface SourceReport {
  storeId: string;
  collector: CollectorId;
  status: SourceStatus;
  fromCache: boolean;
  collectedAt: string | null;
  durationMs: number;
  resultCount: number;
  message: string | null;
}

export interface CollectorTask {
  store: StoreRef;
  collector: ProductCollector;
}

export interface CachedEntry {
  products: NormalizedProduct[];
  collectedAt: Date;
}

/** Cache des résultats par (collecteur, magasin, requête normalisée). */
export interface ResultCache {
  get(collector: CollectorId, storeId: string, query: ParsedQuery): Promise<CachedEntry | null>;
  set(collector: CollectorId, storeId: string, query: ParsedQuery, products: NormalizedProduct[], collectedAt: Date): Promise<void>;
}

export interface RunOptions {
  timeoutMs: number;
  deadlineMs: number;
  forceRefresh: boolean;
  cache: ResultCache | null;
  log: Logger;
  now?: Date;
}

export interface RunOutput {
  products: NormalizedProduct[];
  reports: SourceReport[];
}

class TaskTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TaskTimeout(`Délai dépassé (${ms} ms)`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Exécute les collectes en parallèle. Chaque tâche a son délai maximum, ses erreurs sont isolées :
 * l'échec d'une source produit un rapport d'erreur et n'interrompt pas les autres (résultat partiel).
 */
export async function runCollectors(tasks: CollectorTask[], query: ParsedQuery, opts: RunOptions): Promise<RunOutput> {
  const now = opts.now ?? new Date();
  const memo = new Map<string, Promise<unknown>>();
  const deadline = AbortSignal.timeout(opts.deadlineMs);

  const run = async ({ store, collector }: CollectorTask): Promise<{ report: SourceReport; products: NormalizedProduct[] }> => {
    const started = Date.now();
    const base = { storeId: store.storeId, collector: collector.id };
    const report = (status: SourceStatus, products: NormalizedProduct[], extra: Partial<SourceReport> = {}) => ({
      report: { ...base, status, fromCache: false, collectedAt: null, durationMs: Date.now() - started, resultCount: products.length, message: null, ...extra },
      products,
    });

    const link = store.catalogs.find((c) => c.collector === collector.id);
    const availability = collector.availability();
    if (availability.status === 'UNAVAILABLE' || link?.status === 'UNAVAILABLE') {
      return report('UNAVAILABLE', [], { message: link?.reason ?? availability.reason });
    }

    if (opts.cache && !opts.forceRefresh) {
      const cached = await opts.cache.get(collector.id, store.storeId, query).catch((err) => {
        opts.log.warn('cache.read_failed', { ...base, message: err?.message });
        return null;
      });
      if (cached) {
        return report(cached.products.length ? 'OK' : 'EMPTY', cached.products, { fromCache: true, collectedAt: cached.collectedAt.toISOString() });
      }
    }

    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, deadline]);
    try {
      const found = await withTimeout(
        collector.search(store, query, { signal, timeoutMs: opts.timeoutMs, log: opts.log.child(base), now, memo }),
        opts.timeoutMs,
        controller,
      );
      const products = found.slice(0, MAX_RESULTS_PER_SOURCE);
      if (opts.cache) {
        await opts.cache.set(collector.id, store.storeId, query, products, now).catch((err) => {
          opts.log.warn('cache.write_failed', { ...base, message: err?.message });
        });
      }
      return report(products.length ? 'OK' : 'EMPTY', products, { collectedAt: now.toISOString() });
    } catch (err: any) {
      if (err instanceof CollectorUnavailableError) return report('UNAVAILABLE', [], { message: err.message });
      const timedOut = err instanceof TaskTimeout || (err instanceof HttpRequestError && err.code === 'TIMEOUT') || deadline.aborted;
      const message = timedOut ? `Délai dépassé (${opts.timeoutMs} ms)` : err instanceof HttpRequestError ? err.message : 'Erreur interne du collecteur';
      opts.log.warn('collector.failed', { ...base, status: timedOut ? 'TIMEOUT' : 'ERROR', message: err?.message });
      return report(timedOut ? 'TIMEOUT' : 'ERROR', [], { message });
    }
  };

  const results = await Promise.all(tasks.map(run));
  for (const { report } of results) {
    opts.log.info('collector.done', { ...report, message: undefined });
  }
  return { products: results.flatMap((r) => r.products), reports: results.map((r) => r.report) };
}
