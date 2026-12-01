import { clearProspectusCache, LeclercProspectusCollector, parseStorePage } from '../../src/collectors/leclerc/prospectus.collector';
import { advertisedUnitPrice, dedupeByProduct, parseLot, pricingOf, quantityOf, toNormalizedProduct, withoutCaliber } from '../../src/collectors/leclerc/prospectus.mapper';
import { ProspectusMeta, ProspectusProduct } from '../../src/collectors/leclerc/prospectus.types';
import { CollectorUnavailableError } from '../../src/collectors/types';
import { classifyProduct } from '../../src/domain/matching';
import { parseQuery } from '../../src/domain/query';
import { evaluatePromotions } from '../../src/domain/promotions';
import { StoreRef } from '../../src/domain/types';
import { createLogger } from '../../src/utils/logger';
import { buildResult } from '../../src/services/comparison';
import { fixture, jsonResponse, mockFetch } from '../helpers/fixtures';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const metas: Record<string, ProspectusMeta> = fixture('leclerc-prospectus/catalogs-meta-0533.json');
const products: Record<string, ProspectusProduct[]> = fixture('leclerc-prospectus/products-0533.json');
const storePageHtml = readFileSync(join(__dirname, '..', 'fixtures', 'leclerc-prospectus', 'mag-sainte-eulalie.html'), 'utf8');

const now = new Date('2026-12-01T10:00:00Z');
const WEBSITE = 'https://www.e.leclerc/mag/e-leclerc-sainte-eulalie';
/** Catalogue d'où provient chaque ligne de test (pour lui associer ses métadonnées réelles). */
const origin = new Map<ProspectusProduct, string>();
for (const [code, list] of Object.entries(products)) for (const p of list) origin.set(p, code);
const metaOf = (p: ProspectusProduct) => metas[origin.get(p) ?? '26G126G'];
const pick = (name: RegExp | null, label?: string) => {
  const found = [...products['26G126G'], ...products['26G125G']].find((p) => (!name || name.test(p.name)) && (!label || p.discountLabel === label));
  if (!found) throw new Error(`Produit de test introuvable : ${name} ${label ?? ''}`);
  return found;
};
const normalize = (p: ProspectusProduct) => toNormalizedProduct(p, metaOf(p), '0533', 'leclerc-n13637594948', now.toISOString())!;

describe('prospectus E.Leclerc — prix et promotions (lignes réelles de Sainte-Eulalie)', () => {
  it('réduction immédiate (BRII) : prix habituel barré + remise valable sur la période du catalogue', () => {
    const p = normalize(pick(/^MOUSSE AU CHOCOLAT AU LAIT/, 'BRII %'));
    expect(p.price).toBe(3.55);
    expect(p.promotions).toEqual([{ type: 'NEW_PRICE', label: 'Remise immédiate -25 %', promoPrice: 2.66, validFrom: '2026-12-01', validTo: '2026-12-12' }]);
    expect(evaluatePromotions(p.price, p.promotions, now).effectivePrice).toBe(2.66);
    expect(evaluatePromotions(p.price, p.promotions, new Date('2026-12-20T10:00:00Z')).effectivePrice).toBe(3.55);
  });

  it('prix simple : aucune promotion, même avec un prix barré à 0.00', () => {
    const p = normalize(pick(/^JAMBON SEC SUPÉRIEUR/, 'Prix simple'));
    expect(p).toMatchObject({ price: 5.5, promotions: [], quantity: 250, unit: 'g' });
  });

  it('carte E.Leclerc (TEL) : promotion fidélité jamais appliquée', () => {
    const p = normalize(pick(/^CAFÉ GRAINS PUR ARABICA|^RIZ BASMATI BIO/, 'TEL %'));
    expect(p.promotions[0]).toMatchObject({ type: 'LOYALTY', loyaltyProgram: 'Carte E.Leclerc (Ticket E.Leclerc)' });
    const r = evaluatePromotions(p.price, p.promotions, now);
    expect(r.effectivePrice).toBe(p.price);
    expect(r.notApplied[0].reason).toBe('LOYALTY_REQUIRED');
  });

  it('lot (« -X % sur le Xème ») : prix unitaire, promotion conditionnelle jamais appliquée', () => {
    const p = normalize(pick(/^Beurre moulé doux 82%/, '-X% sur le Xeme produit'));
    expect(p.price).toBe(2.89);
    expect(p.promotions).toEqual([
      expect.objectContaining({
        type: 'CONDITIONAL',
        label: 'Par 2 : 4,05 € au lieu de 5,78 €',
        promoPrice: 2.025,
        condition: { minQuantity: 2, description: 'Par 2 : 4,05 € au lieu de 5,78 €' },
      }),
    ]);
    expect(evaluatePromotions(p.price, p.promotions, now)).toMatchObject({ effectivePrice: 2.89, applied: null });
  });

  it('X+Y offerts : lot de 3 pour le prix de 2', () => {
    const p = normalize(pick(/^CAFÉ MOULU/, 'X+Y OFFERTS'));
    expect(p).toMatchObject({ price: 10.49, quantity: 500, unit: 'g', packCount: 2 });
    expect(p.promotions[0]).toMatchObject({ type: 'CONDITIONAL', label: expect.stringMatching(/^Par 3 : 20,98/), condition: { minQuantity: 3 } });
    expect(evaluatePromotions(p.price, p.promotions, now).effectivePrice).toBe(10.49);
  });

  it('produit sans code-barres (rayon à la coupe) : identifiant du catalogue, quantité inconnue plutôt que devinée', () => {
    const p = normalize({ ...pick(/^JAMBON SEC SUPÉRIEUR/), ean: '', description: 'Egalement disponible au même prix kg : Jambon fumé.', name: 'Jambon cuit supérieur Charcutier' });
    expect(p).toMatchObject({ ean: null, productId: expect.any(String), quantity: null, unit: null, price: 5.5 });
    expect(p.productId).not.toBe('');
    expect(buildResult(p, parseQuery('jambon'), now).quality.flags).toContain('UNKNOWN_QUANTITY');
  });

  it('ignore les bandeaux et les lignes sans prix', () => {
    const banner = pick(/^SUR LES PRODUITS/);
    const farine = pick(/^FARINE DE BLÉ$/);
    expect(toNormalizedProduct(banner, metaOf(banner), '0533', 's', 'now')).toBeNull();
    expect(toNormalizedProduct({ ...farine, price: '0.0' }, metaOf(farine), '0533', 's', 'now')).toBeNull();
    expect(toNormalizedProduct({ ...farine, price: 'abc' }, metaOf(farine), '0533', 's', 'now')).toBeNull();
  });

  it('libellé de mécanique inconnu : promotion non interprétée, jamais appliquée', () => {
    const farine = pick(/^FARINE DE BLÉ$/);
    const r = pricingOf({ ...farine, discountLabel: 'Super affaire' }, metaOf(farine))!;
    expect(r.promotions[0]).toMatchObject({ type: 'UNKNOWN', label: 'Offre non interprétée : Super affaire' });
    expect(evaluatePromotions(r.price, r.promotions, now).applied).toBeNull();
  });

  it('modèle commun : source identifiable, période de validité et lien de vérification', () => {
    const p = normalize(pick(/^Beurre moulé doux 82%/));
    expect(p).toMatchObject({
      collector: 'leclerc-prospectus',
      storeId: 'leclerc-n13637594948',
      ean: expect.stringMatching(/^\d{13}$/),
      brand: expect.any(String),
      currency: 'EUR',
      pricedBy: 'PACKAGE',
      availability: 'UNKNOWN',
      productUrl: expect.stringMatching(/^https:\/\/nos-catalogues-promos-v2\.e\.leclerc\/catalog\/26G12[56]G\/0533$/),
    });
    expect(p.source).toMatchObject({
      kind: 'MERCHANT_SITE', proofType: 'CATALOGUE', validFrom: expect.stringMatching(/^2026-1[12]-\d\d$/), validTo: expect.stringMatching(/^2026-12-\d\d$/),
      observedAt: expect.stringMatching(/^2026-1[12]-\d\d$/), reference: expect.stringMatching(/^leclerc-prospectus:26G12[56]G:0533:/),
    });
  });

  it('garde la ligne la moins chère d’un même produit présent dans plusieurs catalogues', () => {
    const a = normalize(pick(/^FARINE DE BLÉ$/));
    const cheaper = { ...a, price: 0.9, source: { ...a.source, reference: 'autre' } };
    expect(dedupeByProduct([a, cheaper]).map((p) => p.source.reference)).toEqual(['autre']);
    expect(dedupeByProduct([a, { ...a, productId: 'autre-ean' }])).toHaveLength(2);
  });
});

describe('prospectus E.Leclerc — quantités vérifiées par le prix au kg affiché', () => {
  const guess = (name: RegExp) => {
    const p = normalize(pick(name));
    return [p.quantity, p.unit, p.packCount];
  };

  it.each([
    ['beurre 225 g', /^Beurre moulé doux/, [225, 'g', null]],
    ['lait 10 x 1 L', /^Lait UHT demi écrémé format XL/, [10_000, 'ml', 10]],
    ['lot offert : 4x125 g + 250 g offerts (750 g)', /^Perle de lait vanille/, [750, 'g', null]],
    ['huile 75 cl (lot « 1,500 L » ignoré)', /^HUILE D'OLIVE VIERGE EXTRA/, [750, 'ml', null]],
    ['œufs : le calibre « 53 g » ne doit pas être pris pour la quantité', /^20 ŒUFS/, [20, 'unit', 20]],
    ['pâtes 4 x 250 g (1 kg)', /^PÂTES AUX OEUFS FRAIS/, [1000, 'g', 4]],
  ])('%s', (_label, name, expected) => {
    expect(guess(name)).toEqual(expected);
  });

  it('un lot vendu au prix de la pièce se déduit du prix (cas réel : kiwi jaune, lot de 3 à 1,65 €)', () => {
    const kiwi = normalize(pick(/^Kiwi jaune/));
    // « Calibre : 88-103g » est la taille d'une pièce : ce n'est pas le poids du produit.
    expect(kiwi).toMatchObject({ price: 1.65, quantity: 3, unit: 'unit', packCount: 3 });
    const r = buildResult(kiwi, parseQuery('kiwi'), now);
    expect(r.price.normalized).toEqual({ value: 0.55, measure: 'PER_UNIT', label: 'EUR/unité' });
    expect(r.quality.flags).toEqual([]);
  });

  it('autres cas réels : avocat (lot de 2), pomme de terre (2 kg), œufs (20), ananas (1,2 kg environ)', () => {
    expect(normalize(pick(/^Avocat/))).toMatchObject({ price: 1.65, quantity: 2, unit: 'unit', packCount: 2 });
    expect(normalize(pick(/^Pomme de terre consommation/))).toMatchObject({ price: 3.02, quantity: 2000, unit: 'g', packCount: null });
    expect(normalize(pick(/^20 ŒUFS/))).toMatchObject({ quantity: 20, unit: 'unit', packCount: 20 });
    expect(normalize(pick(/^ANANAS/))).toMatchObject({ quantity: 1200, unit: 'g' });
  });

  it('un calibre n’est jamais pris pour une quantité : inconnue plutôt que fausse (cas réels : courgette, kiwis, poires, oignons)', () => {
    for (const name of [/^COURGETTE/, /^KIWIS MÛRS/, /^POIRES BIO/, /^OIGNONS JAUNES/]) {
      const p = normalize(pick(name));
      expect({ name: p.name, quantity: p.quantity, unit: p.unit }).toEqual({ name: p.name, quantity: null, unit: null });
      expect(buildResult(p, parseQuery('kiwi'), now).quality.flags).toContain('UNKNOWN_QUANTITY');
    }
    // Une quantité réelle à côté du calibre reste lue (« 500 g. Le kg : 4,18 € »).
    expect(normalize(pick(/^CHAMPIGNON/))).toMatchObject({ quantity: 500, unit: 'g' });
  });

  it('retire le calibre sans toucher au reste', () => {
    expect(withoutCaliber('Catégorie : 1\nCalibre : 88-103g\nSoit 0,55 € la pièce du lot indivisible.')).toBe('Catégorie : 1\nSoit 0,55 € la pièce du lot indivisible.');
    expect(withoutCaliber('Calibre : 95/105g Variété : Hayward.')).not.toMatch(/105/);
    expect(withoutCaliber('Calibre moyen à gros (entre 53 g et 73 g). Soit l’œuf : 0,22 €.')).toContain('Soit l’œuf : 0,22 €');
    expect(withoutCaliber('500 g. Le kg : 4,18 €.')).toBe('500 g. Le kg : 4,18 €.');
  });

  it('prix au kg, au litre et à la pièce affichés', () => {
    expect(advertisedUnitPrice('250 g. / Le kg : 13,60 €. / Par 2 (500 g) : 5,10 € au lieu de 5,78 €. Le kg : 9 €')).toEqual({ measure: 'g', value: 13.6 });
    expect(advertisedUnitPrice('8 x 1 L (8 L).Le L : 1,24 €.')).toEqual({ measure: 'ml', value: 1.24 });
    expect(advertisedUnitPrice("Calibre 53 g à 73 g. / Soit l’œuf du lot indivisible : 0,22 €.")).toEqual({ measure: 'unit', value: 0.22 });
    expect(advertisedUnitPrice('Soit 0,55 € la pièce du lot indivisible.')).toEqual({ measure: 'unit', value: 0.55 });
    expect(advertisedUnitPrice('Calibre : 35/55mm\nSoit 1,51 € le kg')).toEqual({ measure: 'g', value: 1.51 });
    expect(advertisedUnitPrice('Par 2 (1 kg) : Le kg : 3,39 €')).toBeNull();
    expect(advertisedUnitPrice('')).toBeNull();
  });

  it('une quantité déduite du prix annoncé doit être entière pour une pièce', () => {
    expect(quantityOf('Kiwi', 'Soit 0,55 € la pièce du lot indivisible.', 1.65)).toEqual({ quantity: 3, unit: 'unit', packCount: 3 });
    expect(quantityOf('Kiwi', 'Soit 0,55 € la pièce du lot indivisible.', 0.55)).toEqual({ quantity: 1, unit: 'unit', packCount: null });
    expect(quantityOf('Kiwi', 'Soit 0,55 € la pièce du lot indivisible.', 1.7)).toEqual({ quantity: null, unit: null, packCount: null });
    expect(quantityOf('Pommes', 'Soit 1,51 € le kg', 3.02)).toEqual({ quantity: 2000, unit: 'g', packCount: null });
  });

  it('quantité inconnue plutôt que devinée quand elle contredit le prix au kg', () => {
    expect(quantityOf('PRODUIT', '500 g. Le kg : 20 €', 3)).toEqual({ quantity: null, unit: null, packCount: null });
    expect(quantityOf('PRODUIT', '500 g. Le kg : 6 €', 3)).toEqual({ quantity: 500, unit: 'g', packCount: null });
    expect(quantityOf('PRODUIT', '', 3)).toEqual({ quantity: null, unit: null, packCount: null });
  });

  it('lot « Par N (…) : x € au lieu de y € »', () => {
    expect(parseLot('1 kg.Par 2 (2 kg) : 1,44 € au lieu de 2,18 €.Le kg : 0,72 €.')).toEqual({ count: 2, lotPrice: 1.44, regularLotPrice: 2.18 });
    expect(parseLot('Par 2 : 7,95 € au lieu de 15,90 €.')).toEqual({ count: 2, lotPrice: 7.95, regularLotPrice: 15.9 });
    expect(parseLot('250 g')).toBeNull();
    expect(parseLot('Par 2 (500 g) : 9 € au lieu de 5 €')).toBeNull();
  });

  it('calcule le prix au kg cohérent avec celui du catalogue dans un résultat de comparaison', () => {
    const r = buildResult(normalize(pick(/^Beurre moulé doux 82%/)), parseQuery('beurre doux'), now);
    expect(r.price).toMatchObject({ regular: 2.89, effective: 2.89, normalized: { value: 12.84, measure: 'PER_KG' } });
    expect(r.promotions[0]).toMatchObject({ applied: false, notAppliedReason: 'CONDITIONAL' });
    expect(r.match.level).toBe('EQUIVALENT');
    expect(r.source).toMatchObject({ validFrom: '2026-11-24', validTo: '2026-12-05', stale: false });
  });

  it('écarte les faux positifs d’une recherche (corbeille, coffret, dessert lacté)', () => {
    const eggs = parseQuery('oeufs');
    const milk = parseQuery('lait demi-écrémé');
    const level = (q: typeof eggs, name: string) => classifyProduct(q, { name, brand: null, ean: null }).level;
    expect(level(eggs, 'CORBEILLE BOîTE à ŒUFS')).toBe('NOT_COMPARABLE');
    expect(level(eggs, '1. COFFRET POTIONS LAB 2. COFFRET ŒUFS')).toBe('NOT_COMPARABLE');
    expect(level(eggs, "20 ŒUFS FRAIS PAROLE D'ÉLEVEURS !")).toBe('EQUIVALENT');
    expect(level(milk, 'Perle de lait vanille "YOPLAIT"')).toBe('NOT_COMPARABLE');
    expect(level(milk, 'LES PAPILLOTES NOIR LAIT BLANC')).toBe('NOT_COMPARABLE');
    const pasta = parseQuery('pâtes');
    expect(level(pasta, 'MINI PÂTÉ EN CROÛTE SUPÉRIEUR')).toBe('NOT_COMPARABLE');
    expect(level(pasta, 'PÂTES FRAÎCHES AU FROMAGE BOURSIN AIL ET FINES HERBES')).toBe('NOT_COMPARABLE');
    expect(level(pasta, 'PÂTES AUX OEUFS FRAIS')).toBe('EQUIVALENT');
    expect(level(pasta, 'TAGLIATELLES FRAÎCHES')).toBe('EQUIVALENT');
  });
});

describe('prospectus E.Leclerc — collecteur', () => {
  const collector = new LeclercProspectusCollector();
  const store: StoreRef = { storeId: 'leclerc-n13637594948', chain: 'leclerc', name: 'E.Leclerc', osm: { type: 'node', id: 13637594948 }, website: WEBSITE, catalogs: [] };
  const ctx = () => ({ signal: new AbortController().signal, timeoutMs: 5000, log: createLogger(), now, memo: new Map() });
  const productsByDoc = new Map(Object.entries(metas).map(([code, m]) => [m.documentUid, products[code] ?? []]));

  function mockLeclerc(options: { page?: string | Response } = {}) {
    return mockFetch((url) => {
      if (url.hostname === 'www.e.leclerc') {
        const page = options.page ?? storePageHtml;
        return page instanceof Response ? page : new Response(page, { status: 200 });
      }
      const doc = url.pathname.match(/^\/document\/([a-f0-9]+)\/products$/)?.[1];
      if (doc) return jsonResponse(productsByDoc.get(doc) ?? []);
      const code = url.pathname.match(/^\/([A-Z0-9]+)\/0533$/)?.[1];
      return code && metas[code] ? jsonResponse(metas[code]) : new Response('not found', { status: 404 });
    });
  }

  beforeEach(() => clearProspectusCache());
  afterEach(() => jest.restoreAllMocks());

  it('lit le code magasin sur la page e.leclerc puis les catalogues alimentaires en cours', async () => {
    const spy = mockLeclerc();
    const found = await collector.search(store, parseQuery('beurre doux'), ctx());

    const urls = spy.mock.calls.map((c) => new URL(String(c[0])));
    expect(urls[0].href).toBe(WEBSITE);
    const downloaded = urls.filter((u) => u.pathname.includes('/products')).map((u) => u.pathname.split('/')[2]);
    const expectedDocs = ['26C041H', '26G047G', '26G089G', '26G125G', '26G126G'].map((c) => metas[c].documentUid).sort();
    expect(downloaded.sort()).toEqual(expectedDocs);
    expect(urls.filter((u) => /^\/[A-Z0-9]+\/0533$/.test(u.pathname))).toHaveLength(13);

    expect(found.map((p) => p.name)).toEqual(expect.arrayContaining(['Beurre moulé doux 82% Mat. Gr.', 'BEURRE BARATTE GRAND CRU DOUX 82% MAT.GR.']));
    expect(found.every((p) => p.storeId === store.storeId && p.collector === 'leclerc-prospectus')).toBe(true);
    expect(found.every((p) => classifyProduct(parseQuery('beurre doux'), p).level !== 'NOT_COMPARABLE')).toBe(true);
  });

  it("s'identifie honnêtement (User-Agent komparo-api, jamais un navigateur) et envoie le Referer attendu par l'API", async () => {
    const spy = mockLeclerc();
    await collector.search(store, parseQuery('farine'), ctx());
    for (const [input, init] of spy.mock.calls) {
      const headers = init?.headers as Record<string, string>;
      expect(headers['User-Agent']).toMatch(/^komparo-api\//);
      expect(headers['User-Agent']).not.toMatch(/Mozilla|Chrome|Safari/);
      if (new URL(String(input)).hostname.endsWith('-api.e.leclerc')) expect(headers.Referer).toBe('https://nos-catalogues-promos-v2.e.leclerc/');
    }
  });

  it("n'interroge pas les catalogues hors période", async () => {
    const spy = mockLeclerc();
    const found = await collector.search(store, parseQuery('beurre doux'), { ...ctx(), now: new Date('2027-01-15T10:00:00Z') });
    expect(found).toEqual([]);
    expect(spy).toHaveBeenCalled();
  });

  it('réutilise la page magasin et les catalogues déjà chargés (cache mémoire)', async () => {
    const spy = mockLeclerc();
    await collector.search(store, parseQuery('beurre doux'), ctx());
    const calls = spy.mock.calls.length;
    const farine = await collector.search(store, parseQuery('farine'), ctx());
    expect(spy.mock.calls.length).toBe(calls);
    expect(farine.map((p) => p.name)).toEqual(expect.arrayContaining(['FARINE DE BLÉ', 'FARINE DE BLÉ BIO']));
  });

  it("refuse une URL de magasin qui n'est pas une page e.leclerc (donnée OSM non maîtrisée)", async () => {
    const spy = mockLeclerc();
    for (const website of [null, 'https://evil.example/mag/e-leclerc-x', 'http://www.e.leclerc/mag/e-leclerc-x', 'https://www.e.leclerc/mag/../admin', 'https://www.e.leclerc.evil.example/mag/x']) {
      await expect(collector.search({ ...store, website }, parseQuery('lait'), ctx())).rejects.toBeInstanceOf(CollectorUnavailableError);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('signale une page magasin à la structure inattendue au lieu de renvoyer un résultat vide', async () => {
    mockLeclerc({ page: '<html>plus de catalogues ici</html>' });
    await expect(collector.search(store, parseQuery('lait'), ctx())).rejects.toThrow('structure inattendue');
  });

  it("ne garde pas un échec en cache et propage les erreurs réseau", async () => {
    mockLeclerc({ page: new Response('down', { status: 503 }) });
    await expect(collector.search(store, parseQuery('lait'), ctx())).rejects.toMatchObject({ status: 503 });
    jest.restoreAllMocks();
    mockLeclerc();
    await expect(collector.search(store, parseQuery('farine'), ctx())).resolves.not.toHaveLength(0);
  });

  it('déduit le catalogue du magasin depuis le tag OSM website', () => {
    const identity = (website: string | null) => ({ chain: 'leclerc' as const, name: 'x', osm: { type: 'node' as const, id: 1 }, website });
    expect(collector.catalogFor(identity(WEBSITE))).toMatchObject({ collector: 'leclerc-prospectus', status: 'AVAILABLE', mapping: 'INFERRED', merchantId: 'e-leclerc-sainte-eulalie', url: WEBSITE });
    expect(collector.catalogFor(identity(null))).toMatchObject({ status: 'UNAVAILABLE', mapping: 'UNRESOLVED' });
    expect(collector.catalogFor({ ...identity(WEBSITE), chain: 'carrefour' })).toBeNull();
    expect(collector.availability().status).toBe('AVAILABLE');
  });

  it('analyse la page magasin : code et catalogues', () => {
    expect(parseStorePage(storePageHtml)).toEqual({ code: '0533', catalogCodes: expect.arrayContaining(['26G126G', '26G125G']) });
    expect(parseStorePage(storePageHtml)!.catalogCodes).toHaveLength(13);
    expect(parseStorePage('<html></html>')).toBeNull();
  });
});
