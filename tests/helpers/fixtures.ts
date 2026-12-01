import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Réponses réelles enregistrées le 2026-11-30 (voir docs/VALIDATION-SOURCES.md). */
export function fixture<T = any>(path: string): T {
  return JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', path), 'utf8'));
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Remplace `fetch` par un routeur (URL -> réponse) pour des tests sans réseau. */
export function mockFetch(route: (url: URL, init?: RequestInit) => Promise<Response> | Response) {
  return jest.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return route(url, init);
  });
}

/** Réponse qui n'arrive qu'à l'annulation de la requête (simulation d'une source qui ne répond pas). */
export function hangingResponse(init?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' })));
  });
}
