import { config } from '../config/env';

export class HttpRequestError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly retryable: boolean,
    readonly code: 'TIMEOUT' | 'NETWORK' | 'HTTP' | 'PARSE' = 'HTTP',
  ) {
    super(message);
    this.name = 'HttpRequestError';
  }
}

export interface FetchOptions {
  timeoutMs: number;
  /** Nouvelles tentatives après la première (erreurs réseau, 429, 5xx). */
  retries?: number;
  signal?: AbortSignal;
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new HttpRequestError('Requête annulée', null, false, 'TIMEOUT'));
    }, { once: true });
  });

/** GET/POST JSON avec délai maximum, annulation et nouvelles tentatives limitées (backoff court). */
export function fetchJson<T>(url: string, opts: FetchOptions): Promise<T> {
  return fetchWithRetries(url, opts, 'application/json', (res) => res.json() as Promise<T>);
}

/** Même contrat que `fetchJson` pour une page HTML ou un texte. */
export function fetchText(url: string, opts: FetchOptions): Promise<string> {
  return fetchWithRetries(url, opts, 'text/html,application/xhtml+xml', (res) => res.text());
}

async function fetchWithRetries<T>(url: string, opts: FetchOptions, accept: string, read: (res: Response) => Promise<T>): Promise<T> {
  const retries = opts.retries ?? 0;
  let lastError: HttpRequestError | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(250 * 2 ** (attempt - 1), opts.signal);
    try {
      return await fetchOnce<T>(url, opts, accept, read);
    } catch (err) {
      lastError = err instanceof HttpRequestError ? err : new HttpRequestError(String(err), null, false, 'NETWORK');
      if (!lastError.retryable || opts.signal?.aborted) break;
    }
  }
  throw lastError!;
}

async function fetchOnce<T>(url: string, opts: FetchOptions, accept: string, read: (res: Response) => Promise<T>): Promise<T> {
  const signals = [AbortSignal.timeout(opts.timeoutMs)];
  if (opts.signal) signals.push(opts.signal);
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? 'GET',
      body: opts.body,
      headers: { 'User-Agent': config.userAgent, Accept: accept, ...opts.headers },
      signal: AbortSignal.any(signals),
    });
  } catch (err: any) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new HttpRequestError(`Délai dépassé (${opts.timeoutMs} ms)`, null, !opts.signal?.aborted, 'TIMEOUT');
    }
    throw new HttpRequestError(`Erreur réseau : ${err?.message ?? err}`, null, true, 'NETWORK');
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new HttpRequestError(`HTTP ${res.status}`, res.status, res.status === 429 || res.status >= 500, 'HTTP');
  }
  try {
    return await read(res);
  } catch {
    throw new HttpRequestError('Réponse illisible', res.status, false, 'PARSE');
  }
}
