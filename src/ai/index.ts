import { config } from '../config/env';
import { ParsedQuery } from '../domain/types';
import { Logger } from '../utils/logger';
import { AiProvider } from './types';

let provider: AiProvider | null = null;

/**
 * Aucun fournisseur n'est imposé en V1 (`AI_PROVIDER=none` par défaut). Un fournisseur (OpenAI, Bedrock…)
 * s'intègre en implémentant `AiProvider` puis en l'enregistrant avec `setAiProvider`.
 */
export function getAiProvider(): AiProvider | null {
  return config.aiProvider === 'none' && !provider ? null : provider;
}

export function setAiProvider(value: AiProvider | null): void {
  provider = value;
}

/**
 * Complète l'interprétation déterministe par l'IA uniquement si aucune catégorie n'a été reconnue,
 * dans la limite d'appels configurée. Toute erreur IA est ignorée (les règles suffisent).
 */
export async function refineQuery(query: ParsedQuery, log: Logger, signal?: AbortSignal): Promise<ParsedQuery> {
  const ai = getAiProvider();
  if (!ai || query.category || query.ean || config.aiMaxCallsPerRequest < 1) return query;
  try {
    const hint = await ai.interpretQuery(query.raw, query, signal);
    if (!hint) return query;
    log.info('ai.query_refined', { provider: ai.id });
    return {
      ...query,
      searchTerms: [...new Set([...(hint.searchTerms ?? []), ...query.searchTerms])].slice(0, 4),
      attributes: { ...(hint.attributes ?? {}), ...query.attributes },
      interpretedBy: 'AI',
    };
  } catch (err: any) {
    log.warn('ai.failed', { provider: ai.id, message: err?.message });
    return query;
  }
}
