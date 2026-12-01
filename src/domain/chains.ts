import { ChainId } from './constants';

export interface ChainDef {
  id: ChainId;
  label: string;
  /** Identifiants Wikidata des enseignes (tag OSM `brand:wikidata`). */
  wikidata: string[];
  /** Repli quand `brand:wikidata` est absent : nom ou marque OSM. */
  namePattern: RegExp;
  /** Requêtes Nominatim (une par bannière) : « <enseigne> supermarket ». */
  nominatimQueries: string[];
  formats: Array<[RegExp, string]>;
}

export const CHAINS: Record<ChainId, ChainDef> = {
  leclerc: {
    id: 'leclerc',
    label: 'E.Leclerc',
    wikidata: ['Q1273376'],
    namePattern: /\bleclerc\b/i,
    nominatimQueries: ['Leclerc supermarket'],
    formats: [[/drive/i, 'DRIVE'], [/express/i, 'EXPRESS'], [/relais/i, 'RELAIS'], [/.*/, 'HYPER']],
  },
  carrefour: {
    id: 'carrefour',
    label: 'Carrefour',
    wikidata: ['Q217599', 'Q2689639', 'Q2940188', 'Q2940190', 'Q2940187', 'Q3117359'],
    namePattern: /^carrefour\b/i,
    nominatimQueries: ['Carrefour supermarket'],
    formats: [[/drive/i, 'DRIVE'], [/market/i, 'MARKET'], [/city/i, 'CITY'], [/express/i, 'EXPRESS'], [/contact/i, 'CONTACT'], [/.*/, 'HYPER']],
  },
  superu: {
    id: 'superu',
    label: 'Super U',
    wikidata: ['Q2529029'],
    namePattern: /^(super u|hyper u|u express|marché u)\b/i,
    nominatimQueries: ['Super U supermarket', 'Hyper U supermarket', 'U Express supermarket'],
    formats: [[/drive/i, 'DRIVE'], [/hyper/i, 'HYPER'], [/express/i, 'EXPRESS'], [/.*/, 'SUPER']],
  },
};

/** Enseigne d'un objet OSM : d'abord `brand:wikidata`, puis la marque ou le nom. */
export function identifyChain(tags: { wikidata?: string | null; brand?: string | null; name?: string | null }): ChainId | null {
  for (const chain of Object.values(CHAINS)) {
    if (tags.wikidata && chain.wikidata.includes(tags.wikidata)) {
      // Système U regroupe aussi des stations-service et des enseignes non alimentaires.
      if (chain.id === 'superu' && tags.name && /station|location|drive pi[eé]ton/i.test(tags.name)) return null;
      return chain.id;
    }
  }
  for (const chain of Object.values(CHAINS)) {
    if ((tags.brand && chain.namePattern.test(tags.brand)) || (tags.name && chain.namePattern.test(tags.name))) return chain.id;
  }
  return null;
}

export function formatOf(chain: ChainId, name: string): string {
  return CHAINS[chain].formats.find(([re]) => re.test(name))![1];
}
