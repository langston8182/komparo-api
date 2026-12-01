import { ParsedQuery } from '../domain/types';

/**
 * Fournisseur d'IA facultatif (OpenAI, Amazon Bedrock…). Il ne peut qu'aider à interpréter une recherche ;
 * il ne fournit jamais de prix, d'URL, de produit ou de promotion.
 */
export interface AiProvider {
  readonly id: string;
  /** Propose une interprétation quand les règles déterministes n'ont reconnu aucune catégorie. */
  interpretQuery(raw: string, deterministic: ParsedQuery, signal?: AbortSignal): Promise<Partial<Pick<ParsedQuery, 'searchTerms' | 'attributes'>> | null>;
}
