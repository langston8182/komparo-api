import { extractAttributes } from '../../src/domain/attributes';
import { categoryById, detectCategory } from '../../src/domain/categories';
import { classifyProduct } from '../../src/domain/matching';
import { parseQuery } from '../../src/domain/query';
import { tokenize } from '../../src/utils/text';

const p = (name: string, brand: string | null = null, ean: string | null = null) => ({ name, brand, ean });

describe('interprétation de la recherche', () => {
  it('reconnaît catégorie et matière grasse', () => {
    const q = parseQuery('  steak haché 5%  ');
    expect(q.raw).toBe('steak haché 5%');
    expect(q.tokens).toEqual(['steak', 'hache']);
    expect(q.category?.id).toBe('boeuf-hache');
    expect(q.attributes).toEqual({ fatPercentage: 5 });
    expect(q.searchTerms).toEqual(['steak haché', 'steak hache', 'haché', 'steak']);
  });

  it('reconnaît un code-barres', () => {
    const q = parseQuery('3256224621522');
    expect(q.ean).toBe('3256224621522');
    expect(q.category).toBeNull();
  });

  it('lit les critères usuels', () => {
    expect(parseQuery('lait demi-écrémé bio').attributes).toEqual({ milkFat: 'semi-skimmed', organic: true });
    expect(parseQuery('beurre demi sel').attributes).toEqual({ butterSalt: 'semi-salted' });
    expect(parseQuery('oeufs plein air').attributes).toEqual({ eggRearing: 'free-range' });
    expect(parseQuery('steak haché surgelé 15% MG').attributes).toEqual({ fatPercentage: 15, storageType: 'frozen' });
  });

  it('distingue pommes et pommes de terre', () => {
    expect(detectCategory(tokenize('pommes de terre'))?.id).toBe('pommes-de-terre');
    expect(detectCategory(tokenize('pommes gala'))?.id).toBe('pommes');
    expect(detectCategory(tokenize('compote de pommes'))).toBeNull();
  });

  it("n'interprète pas un pourcentage nu hors catégorie concernée", () => {
    expect(extractAttributes('Jus 100% pur jus', null)).toEqual({});
    expect(extractAttributes('Le steak haché 100% boeuf', categoryById('boeuf-hache'))).toEqual({ animal: 'beef' });
  });
});

describe('correspondance des produits', () => {
  const q = parseQuery('steak haché 5%');

  it('équivalents malgré des libellés et marques différents', () => {
    expect(classifyProduct(q, p('Steak haché pur bœuf 5%', 'Marque Repère')).level).toBe('EQUIVALENT');
    expect(classifyProduct(q, p('Bœuf haché 5% MG', 'Charal')).level).toBe('EQUIVALENT');
    expect(classifyProduct(q, p('Steak haché, 5% Matière Grasse, France, VBF', 'U')).level).toBe('EQUIVALENT');
  });

  it('similaire si un critère diffère ou est invérifiable', () => {
    const fat15 = classifyProduct(q, p('Steak haché 15%MG HALAL'));
    expect(fat15.level).toBe('SIMILAR');
    expect(fat15.mismatched).toEqual(['fatPercentage']);
    const unknownFat = classifyProduct(q, p('Le steak haché 100% boeuf', 'Isla Délice'));
    expect(unknownFat.level).toBe('SIMILAR');
    expect(unknownFat.unknown).toEqual(['fatPercentage']);
    const veal = classifyProduct(q, p('Steak haché pur veau 5%'));
    expect(veal.level).toBe('SIMILAR');
    expect(veal.mismatched).toContain('animal');
  });

  it('non comparable pour un plat préparé ou un autre produit', () => {
    expect(classifyProduct(q, p("Steak haché - purée à l'Emmental", "La Cuisine d'Océane")).level).toBe('NOT_COMPARABLE');
    expect(classifyProduct(q, p('Nuggets de poulet')).level).toBe('NOT_COMPARABLE');
  });

  it("exige le mot qui désigne le produit (cas réel : « Epinards hachés à la crème fraîche »)", () => {
    expect(classifyProduct(q, p('Epinards hachés à la crème fraîche')).level).toBe('NOT_COMPARABLE');
    expect(classifyProduct(q, p('Steak de boeuf')).level).toBe('SIMILAR');
    expect(classifyProduct(q, p("Frites coupées rustique pom'steak")).level).toBe('NOT_COMPARABLE');
  });

  it("écarte les dérivés de l'huile d'olive (cas réel : vinaigrette)", () => {
    const huile = parseQuery("huile d'olive");
    expect(classifyProduct(huile, p("Huile d'olive vierge extra Bouteille 1,5 L")).level).toBe('EQUIVALENT');
    expect(classifyProduct(huile, p("Vinaigrette Vinaigre balsamique Huile d'olive")).level).toBe('NOT_COMPARABLE');
  });

  it('distingue la forme du sucre et écarte les dérivés (cas réels Open Prices)', () => {
    const sucre = parseQuery('sucre en poudre');
    expect(sucre.attributes).toEqual({ sugarForm: 'powder' });
    expect(classifyProduct(sucre, p('Sucre en poudre')).level).toBe('EQUIVALENT');
    expect(classifyProduct(sucre, p('Sucre semoule')).level).toBe('EQUIVALENT');
    expect(classifyProduct(sucre, p('Sucre Roux en Morceau Pure Canne')).mismatched).toContain('sugarForm');
    for (const name of ['Pop corn sucre de canne', 'Pâte à sucre Blanc', 'Nature sans sucres 12 x 100 g', 'Soda sans sucres Bouteille- Coca-Cola -', 'Pepsi Zéro sucres 2 L maxi format']) {
      expect(classifyProduct(sucre, p(name)).level).toBe('NOT_COMPARABLE');
    }
  });

  it('distingue le beurre allégé (cas réels Open Prices)', () => {
    const beurre = parseQuery('beurre doux');
    expect(classifyProduct(beurre, p('Beurre extra fin doux 82% MG')).level).toBe('EQUIVALENT');
    for (const name of ['Beurre doux 60%', 'Le Beurre Doux Leger 41%MG Barquette', 'Beurre à teneur réduite en M.G. (60%) doux']) {
      const m = classifyProduct(beurre, p(name));
      expect(m.level).toBe('SIMILAR');
      expect(m.mismatched).toContain('reducedFat');
    }
    expect(classifyProduct(parseQuery('beurre doux allégé'), p('Beurre doux léger')).level).toBe('EQUIVALENT');
  });

  it('ne conclut pas sur la seule similarité des noms', () => {
    // Tous les mots présents, mais la matière grasse diffère.
    expect(classifyProduct(q, p('Steak haché 20% top budget 1kg')).level).toBe('SIMILAR');
  });

  it('identique par code-barres', () => {
    const byEan = parseQuery('3256224621522');
    expect(classifyProduct(byEan, p('x', null, '3256224621522')).level).toBe('IDENTICAL');
    expect(classifyProduct(byEan, p('x', null, '3256224621607')).level).toBe('NOT_COMPARABLE');
  });

  it('sans catégorie connue, exige tous les mots pour l’équivalence', () => {
    const nutella = parseQuery('nutella');
    expect(nutella.category).toBeNull();
    expect(classifyProduct(nutella, p('Pâte à tartiner', 'Nutella')).level).toBe('EQUIVALENT');
    expect(classifyProduct(parseQuery('confiture fraise'), p('Confiture abricot')).level).toBe('SIMILAR');
  });

  it('respecte les critères demandés (bio, demi-écrémé)', () => {
    const lait = parseQuery('lait demi-écrémé bio');
    expect(classifyProduct(lait, p('Lait demi-écrémé bio UHT')).level).toBe('EQUIVALENT');
    expect(classifyProduct(lait, p('Lait demi-écrémé UHT')).level).toBe('SIMILAR');
    expect(classifyProduct(lait, p('Lait entier bio')).level).toBe('SIMILAR');
    expect(classifyProduct(lait, p('Lait de coco')).level).toBe('NOT_COMPARABLE');
  });
});
