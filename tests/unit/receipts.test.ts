import { receiptLineToProduct, sanitizeAnalysis, validateReceiptInput, validDay } from '../../src/domain/receipts';
import { extractJson } from '../../src/receipts/reader';
import { matchesMime } from '../../src/services/receipts';
import { HttpError } from '../../src/utils/validation';

const NOW = new Date('2026-12-01T12:00:00Z');

describe('sanitizeAnalysis (sortie du modèle jamais crue sur parole)', () => {
  it('garde les lignes valides, arrondit et vérifie la somme avec le total', () => {
    const a = sanitizeAnalysis(
      {
        merchant: ' E.Leclerc ',
        date: '2026-11-28',
        total: 6.6,
        lines: [
          { label: 'Kiwi jaune lot de 3', quantity: 1, weightKg: null, total: 1.65 },
          { label: 'Beurre doux 250 g', quantity: 2, weightKg: null, total: 4.95 },
        ],
      },
      NOW,
    );
    expect(a).toMatchObject({ merchant: 'E.Leclerc', purchasedOn: '2026-11-28', total: 6.6, sumOfLines: 6.6, warnings: [] });
    expect(a.lines).toHaveLength(2);
  });

  it('signale un écart entre la somme des lignes et le total', () => {
    const a = sanitizeAnalysis({ date: '2026-11-28', total: 20, lines: [{ label: 'Lait demi-écrémé 1 L', quantity: 1, total: 1.2 }] }, NOW);
    expect(a.warnings.join(' ')).toMatch(/somme des lignes \(1\.20 €\).*total du ticket \(20\.00 €\)/);
  });

  it('écarte les lignes invalides ou aberrantes et signale la date manquante', () => {
    const a = sanitizeAnalysis(
      {
        date: '2031-01-01',
        total: 'beaucoup',
        lines: [
          { label: 'Pain', quantity: 1, total: -2 },
          { label: 'X', quantity: 1, total: 1 },
          { label: 'Jambon', quantity: 1, total: 100000 },
          { label: 'Pâtes 500 g', quantity: 1, total: 1.1 },
          'n’importe quoi',
        ],
      },
      NOW,
    );
    expect(a.lines.map((l) => l.label)).toEqual(['Pâtes 500 g']);
    expect(a.purchasedOn).toBeNull();
    expect(a.total).toBeNull();
    expect(a.warnings.join(' ')).toMatch(/4 ligne\(s\)/);
    expect(a.warnings.join(' ')).toMatch(/Date du ticket non reconnue/);
  });

  it('résiste à une sortie qui n’est pas un objet', () => {
    for (const raw of [null, 'texte', [], 42]) expect(sanitizeAnalysis(raw, NOW).lines).toEqual([]);
  });

  it('neutralise les caractères de contrôle et limite le nombre de lignes', () => {
    const lines = Array.from({ length: 400 }, () => ({ label: 'Lait\n\u0000 1 L', quantity: 1, total: 1 }));
    const a = sanitizeAnalysis({ lines }, NOW);
    expect(a.lines).toHaveLength(200);
    expect(a.lines[0].label).toBe('Lait 1 L');
  });
});

describe('validateReceiptInput', () => {
  const valid = { storeId: 'leclerc-n13637594948', purchasedOn: '2026-11-28', total: 3.3, lines: [{ label: 'Kiwi jaune lot de 3', quantity: 2, total: 3.3 }] };

  it('accepte un ticket complet', () => {
    expect(validateReceiptInput(valid, NOW)).toMatchObject({ storeId: 'leclerc-n13637594948', merchant: null, purchasedOn: '2026-11-28', total: 3.3 });
  });

  it('refuse une date impossible, passée trop loin ou future', () => {
    for (const purchasedOn of ['2026-02-31', '2010-01-01', '2027-06-01', '28/11/2026']) {
      expect(() => validateReceiptInput({ ...valid, purchasedOn }, NOW)).toThrow(HttpError);
    }
    expect(validDay('2026-12-01', NOW)).toBe(true);
  });

  it('détaille les erreurs par ligne', () => {
    try {
      validateReceiptInput({ ...valid, storeId: '../x', lines: [{ label: 'ok ok', quantity: 1, total: 1 }, { label: '', total: 0 }] }, NOW);
      throw new Error('attendu : 400');
    } catch (err: any) {
      expect(err.statusCode).toBe(400);
      expect(Object.keys(err.details)).toEqual(expect.arrayContaining(['storeId', 'lines[1].label', 'lines[1].total']));
    }
  });

  it('exige au moins une ligne', () => {
    expect(() => validateReceiptInput({ ...valid, lines: [] }, NOW)).toThrow(HttpError);
  });
});

describe('receiptLineToProduct', () => {
  const receipt = { id: 'abc', storeId: 'leclerc-n1', purchasedOn: '2026-11-28', createdAt: new Date('2026-11-29T10:00:00Z') };

  it('lot de pièces : prix d’un conditionnement par article acheté', () => {
    const p = receiptLineToProduct(receipt, { label: 'Kiwi jaune lot de 3', quantity: 2, weightKg: null, total: 3.3 }, 0);
    expect(p).toMatchObject({ collector: 'receipt', price: 1.65, pricedBy: 'PACKAGE', name: 'Kiwi jaune lot de 3' });
    expect(p.source).toMatchObject({ name: 'Ticket de caisse', kind: 'PERSONAL_RECEIPT', observedAt: '2026-11-28T12:00:00.000Z', reference: 'receipt:abc:0' });
  });

  it('conditionnement lu dans le libellé', () => {
    const p = receiptLineToProduct(receipt, { label: 'Beurre doux 250 g', quantity: 1, weightKg: null, total: 2.5 }, 1);
    expect(p).toMatchObject({ price: 2.5, quantity: 250, unit: 'g', pricedBy: 'PACKAGE' });
  });

  it('produit au poids : prix au kilo', () => {
    const p = receiptLineToProduct(receipt, { label: 'Pommes Gala', quantity: 1, weightKg: 0.512, total: 2.04 }, 2);
    expect(p).toMatchObject({ pricedBy: 'KILOGRAM', price: 3.98, quantity: 512, unit: 'g' });
  });

  it('quantité inconnue plutôt que devinée', () => {
    const p = receiptLineToProduct(receipt, { label: 'Baguette tradition', quantity: 1, weightKg: null, total: 1.1 }, 3);
    expect(p.quantity).toBeNull();
  });
});

describe('extractJson', () => {
  it('lit un JSON entouré de balises ou de texte', () => {
    expect(extractJson('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Voici : {"lines": []} merci')).toEqual({ lines: [] });
  });
  it('échoue clairement sans JSON', () => {
    expect(() => extractJson('désolé')).toThrow(/sans JSON/);
    expect(() => extractJson('{oops}')).toThrow();
  });
});

describe('matchesMime', () => {
  it('vérifie les signatures de fichier', () => {
    expect(matchesMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBe(true);
    expect(matchesMime(Buffer.from('%PDF-1.7'), 'application/pdf')).toBe(true);
    expect(matchesMime(Buffer.from('%PDF-1.7'), 'image/png')).toBe(false);
    expect(matchesMime(Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '), 'image/webp')).toBe(true);
    expect(matchesMime(Buffer.from('<html>'), 'image/jpeg')).toBe(false);
  });
});
