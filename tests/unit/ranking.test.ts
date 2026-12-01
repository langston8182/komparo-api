import { dominantMeasure, findCheapest, Rankable, sortResults } from '../../src/domain/ranking';

const item = (resultId: string, level: Rankable['matchLevel'], value: number | null, pkg: number | null, score = 0.8, measure: 'PER_KG' | 'PER_L' | 'PER_UNIT' = 'PER_KG'): Rankable => ({
  resultId,
  storeId: resultId.split(':')[0],
  matchLevel: level,
  matchScore: score,
  packagePrice: pkg,
  normalized: value === null ? null : { value, measure },
});

describe('classement', () => {
  const items = [
    item('a:1', 'SIMILAR', 8, 3.99),
    item('b:1', 'EQUIVALENT', 19.92, 2.49),
    item('c:1', 'EQUIVALENT', 17.96, 4.49),
    item('d:1', 'NOT_COMPARABLE', 5, 1),
    item('e:1', 'EQUIVALENT', null, 3),
    item('f:1', 'EQUIVALENT', 2, 2, 0.8, 'PER_UNIT'),
  ];

  it('trie par prix normalisé par palier de correspondance', () => {
    expect(sortResults(items, 'NORMALIZED_PRICE').map((i) => i.resultId)).toEqual(['c:1', 'b:1', 'f:1', 'e:1', 'a:1', 'd:1']);
  });

  it('trie par prix du conditionnement', () => {
    expect(sortResults(items, 'PACKAGE_PRICE').map((i) => i.resultId)).toEqual(['f:1', 'b:1', 'e:1', 'c:1', 'a:1', 'd:1']);
  });

  it('trie par degré de correspondance', () => {
    const r = sortResults([item('a:1', 'SIMILAR', 8, 1, 0.5), item('b:1', 'EQUIVALENT', 10, 1, 0.9), item('c:1', 'EQUIVALENT', 9, 1, 0.9)], 'MATCH');
    expect(r.map((i) => i.resultId)).toEqual(['c:1', 'b:1', 'a:1']);
  });

  it('est déterministe à égalité', () => {
    const r = sortResults([item('z:1', 'EQUIVALENT', 10, 5), item('a:1', 'EQUIVALENT', 10, 5)], 'NORMALIZED_PRICE');
    expect(r.map((i) => i.resultId)).toEqual(['a:1', 'z:1']);
  });

  it('détermine la mesure dominante', () => {
    expect(dominantMeasure(items)).toBe('PER_KG');
    expect(dominantMeasure([])).toBeNull();
  });

  it('désigne le moins cher parmi les équivalents et explique les critères', () => {
    const c = findCheapest(items)!;
    expect(c.resultId).toBe('c:1');
    expect(c.measure).toBe('PER_KG');
    expect(c.criteria.matchLevels).toEqual(['IDENTICAL', 'EQUIVALENT']);
    expect(c.criteria.candidates).toBe(2);
  });

  it('écarte les données douteuses du calcul du moins cher', () => {
    const doubtful = { ...item('z:1', 'EQUIVALENT', 0.04, 3.64, 0.9, 'PER_UNIT'), excludedFromCheapest: true };
    const c = findCheapest([doubtful, item('y:1', 'EQUIVALENT', 0.25, 2.99, 0.9, 'PER_UNIT')])!;
    expect(c.resultId).toBe('y:1');
    expect(c.criteria.candidates).toBe(1);
  });

  it('se rabat sur les similaires sans équivalent, et rien sans prix normalisé', () => {
    expect(findCheapest([item('a:1', 'SIMILAR', 8, 3), item('b:1', 'NOT_COMPARABLE', 1, 1)])!.criteria.matchLevels).toEqual(['SIMILAR']);
    expect(findCheapest([item('a:1', 'EQUIVALENT', null, 3)])).toBeNull();
  });
});
