import { clearAllCollections, buildEvent, startInMemoryDatabase, stopInMemoryDatabase } from '../helpers/setupTestDb';
import { connectToDatabase } from '../../src/config/db';
import { compareProducts } from '../../src/services/comparison';
import { createLogger } from '../../src/utils/logger';
import { ReceiptReader, setReceiptReader } from '../../src/receipts/reader';

import { handler as analyze } from '../../src/handlers/receipts/analyze';
import { handler as createReceipt } from '../../src/handlers/receipts/create';
import { handler as listReceipts } from '../../src/handlers/receipts/list';
import { handler as deleteReceipt } from '../../src/handlers/receipts/delete';

const json = (res: { body?: string }) => JSON.parse(res.body as string);
const STORE = 'leclerc-n13637594948';
const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]).toString('base64');

class FakeReader implements ReceiptReader {
  readonly id = 'fake';
  calls = 0;
  fail = false;
  queue: unknown[] = [];
  async read() {
    this.calls++;
    if (this.fail) throw new Error('Bedrock indisponible');
    if (this.queue.length) return this.queue.shift();
    return {
      merchant: 'E.Leclerc',
      date: '2026-11-28',
      total: 4.25,
      lines: [
        { label: 'Kiwi jaune lot de 3', quantity: 1, weightKg: null, total: 1.65 },
        { label: 'Beurre doux 250 g', quantity: 1, weightKg: null, total: 2.6 },
      ],
    };
  }
}

const reader = new FakeReader();

beforeAll(async () => {
  await startInMemoryDatabase();
  await connectToDatabase();
  const { StoreModel } = await import('../../src/models/store.model');
  await StoreModel.init();
  const { ReceiptQuotaModel } = await import('../../src/models/receipt.model');
  await ReceiptQuotaModel.init();
  setReceiptReader(reader);
});

beforeEach(async () => {
  await clearAllCollections();
  const { StoreModel } = await import('../../src/models/store.model');
  await StoreModel.create({
    storeId: STORE,
    chain: 'leclerc',
    name: 'E.Leclerc Sainte-Eulalie',
    format: 'hypermarket',
    osm: { type: 'node', id: 13637594948 },
    location: { type: 'Point', coordinates: [-0.49, 44.9] },
    source: 'test',
  });
  reader.calls = 0;
  reader.fail = false;
  reader.queue = [];
  delete process.env.RECEIPT_ANALYSES_PER_DAY;
});

afterAll(async () => {
  setReceiptReader(null);
  await stopInMemoryDatabase();
});

const analyzeBody = (extra: Record<string, unknown> = {}) => ({ mimeType: 'image/jpeg', data: JPEG_BASE64, ...extra });
const receiptBody = (extra: Record<string, unknown> = {}) => ({
  storeId: STORE,
  purchasedOn: new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10),
  total: 4.25,
  lines: [
    { label: 'Kiwi jaune lot de 3', quantity: 1, weightKg: null, total: 1.65 },
    { label: 'Beurre doux 250 g', quantity: 1, weightKg: null, total: 2.6 },
  ],
  ...extra,
});

describe('POST /v1/receipts/analyze', () => {
  it('lit le ticket, contrôle la sortie et ne stocke rien', async () => {
    const res = await analyze(buildEvent({ body: analyzeBody() }));
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ merchant: 'E.Leclerc', purchasedOn: '2026-11-28', total: 4.25, sumOfLines: 4.25, warnings: [], reader: 'fake' });
    expect(json(await listReceipts(buildEvent()))).toEqual({ receipts: [] });
  });

  it('exige une authentification', async () => {
    expect((await analyze(buildEvent({ userId: null, body: analyzeBody() }))).statusCode).toBe(401);
    expect(reader.calls).toBe(0);
  });

  it('refuse un type inconnu, un contenu incohérent ou vide, sans appeler le modèle', async () => {
    for (const body of [analyzeBody({ mimeType: 'image/gif' }), analyzeBody({ mimeType: 'application/pdf' }), analyzeBody({ data: '' }), { mimeType: 'image/jpeg' }]) {
      expect((await analyze(buildEvent({ body }))).statusCode).toBe(400);
    }
    expect(reader.calls).toBe(0);
  });

  it('refuse un document trop volumineux', async () => {
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(3_600_000)]).toString('base64');
    expect((await analyze(buildEvent({ body: analyzeBody({ data: big }) }))).statusCode).toBe(413);
  });

  it('plafonne le nombre d’analyses par jour et par utilisateur', async () => {
    process.env.RECEIPT_ANALYSES_PER_DAY = '2';
    for (let i = 0; i < 2; i++) expect((await analyze(buildEvent({ body: analyzeBody() }))).statusCode).toBe(200);
    const third = await analyze(buildEvent({ body: analyzeBody() }));
    expect(third.statusCode).toBe(429);
    expect(reader.calls).toBe(2);
    expect((await analyze(buildEvent({ userId: 'user-2', body: analyzeBody() }))).statusCode).toBe(200);
  });

  const ticket = (lines: number[], total: number) => ({ date: '2026-11-28', total, lines: lines.map((t, i) => ({ label: `Produit ${i} 1 kg`, quantity: 1, total: t })) });

  it('relit le ticket une fois si la somme ne retombe pas sur le total, et garde la lecture la plus cohérente', async () => {
    reader.queue = [ticket([1, 2], 6), ticket([1, 2, 3], 6)];
    const res = await analyze(buildEvent({ body: analyzeBody() }));
    expect(reader.calls).toBe(2);
    expect(json(res)).toMatchObject({ sumOfLines: 6, warnings: [] });
    expect(json(res).lines).toHaveLength(3);
  });

  it('garde la première lecture si la seconde est pire, et signale l’écart', async () => {
    reader.queue = [ticket([1, 2, 2.5], 6), ticket([1], 6)];
    const res = await analyze(buildEvent({ body: analyzeBody() }));
    expect(reader.calls).toBe(2);
    expect(json(res).lines).toHaveLength(3);
    expect(json(res).warnings.join(' ')).toMatch(/somme des lignes/);
  });

  it('ne relit pas un ticket cohérent, et garde la première lecture si la relecture échoue', async () => {
    reader.queue = [ticket([1, 2, 3], 6)];
    await analyze(buildEvent({ body: analyzeBody() }));
    expect(reader.calls).toBe(1);

    reader.calls = 0;
    reader.queue = [ticket([1, 2], 6)];
    const failing = new (class extends FakeReader {
      override async read() {
        this.calls++;
        if (this.calls > 1) throw new Error('timeout');
        return ticket([1, 2], 6);
      }
    })();
    setReceiptReader(failing);
    try {
      const res = await analyze(buildEvent({ body: analyzeBody() }));
      expect(res.statusCode).toBe(200);
      expect(json(res).lines).toHaveLength(2);
    } finally {
      setReceiptReader(reader);
    }
  });

  it('répond 502 si le modèle échoue, sans détail interne', async () => {
    reader.fail = true;
    const res = await analyze(buildEvent({ body: analyzeBody() }));
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toMatch(/Bedrock/);
  });
});

describe('tickets enregistrés', () => {
  it('enregistre, liste et supprime, uniquement pour son propriétaire', async () => {
    const created = await createReceipt(buildEvent({ body: receiptBody() }));
    expect(created.statusCode).toBe(201);
    const id = json(created).id;

    expect(json(await listReceipts(buildEvent())).receipts).toHaveLength(1);
    expect(json(await listReceipts(buildEvent({ userId: 'user-2' }))).receipts).toEqual([]);

    expect((await deleteReceipt(buildEvent({ userId: 'user-2', pathParameters: { receiptId: id } }))).statusCode).toBe(404);
    expect((await deleteReceipt(buildEvent({ pathParameters: { receiptId: 'pas-un-id' } }))).statusCode).toBe(404);
    expect((await deleteReceipt(buildEvent({ pathParameters: { receiptId: id } }))).statusCode).toBe(200);
    expect(json(await listReceipts(buildEvent())).receipts).toEqual([]);
  });

  it('valide le ticket', async () => {
    const res = await createReceipt(buildEvent({ body: receiptBody({ purchasedOn: 'hier', lines: [] }) }));
    expect(res.statusCode).toBe(400);
    expect(Object.keys(json(res).details)).toEqual(expect.arrayContaining(['purchasedOn', 'lines']));
  });

  it('limite le nombre de tickets par utilisateur', async () => {
    process.env.MAX_RECEIPTS_PER_USER = '1';
    try {
      expect((await createReceipt(buildEvent({ body: receiptBody() }))).statusCode).toBe(201);
      expect((await createReceipt(buildEvent({ body: receiptBody() }))).statusCode).toBe(409);
    } finally {
      delete process.env.MAX_RECEIPTS_PER_USER;
    }
  });
});

describe('comparaison avec les tickets', () => {
  const compare = (userId: string | undefined, query: string) =>
    compareProducts({ query, storeIds: [STORE], sortBy: 'NORMALIZED_PRICE', forceRefresh: false, includeNotComparable: false, userId }, { log: createLogger({}), cache: null, collectors: [] });

  it('ajoute les prix payés par l’utilisateur, à sa date, et seulement les siens', async () => {
    await createReceipt(buildEvent({ body: receiptBody() }));

    const mine = await compare('user-1', 'beurre doux');
    expect(mine.results).toHaveLength(1);
    expect(mine.results[0]).toMatchObject({
      collector: 'receipt',
      storeId: STORE,
      name: 'Beurre doux 250 g',
      price: { effective: 2.6, pricedBy: 'PACKAGE', normalized: { value: 10.4, measure: 'PER_KG' } },
      source: { name: 'Ticket de caisse', kind: 'PERSONAL_RECEIPT' },
    });

    expect((await compare('user-2', 'beurre doux')).results).toHaveLength(0);
    expect((await compare(undefined, 'beurre doux')).results).toHaveLength(0);
  });

  it('garde le prix du ticket le plus récent pour un même libellé', async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const line = (total: number) => [{ label: 'Beurre doux 250 g', quantity: 1, weightKg: null, total }];
    await createReceipt(buildEvent({ body: receiptBody({ purchasedOn: day(30), lines: line(2.9) }) }));
    await createReceipt(buildEvent({ body: receiptBody({ purchasedOn: day(2), lines: line(2.6) }) }));
    const r = await compare('user-1', 'beurre doux');
    expect(r.results.map((x) => x.price.effective)).toEqual([2.6]);
  });

  it('ignore les tickets d’un autre magasin ou sans magasin', async () => {
    await createReceipt(buildEvent({ body: receiptBody({ storeId: 'leclerc-w1' }) }));
    await createReceipt(buildEvent({ body: receiptBody({ storeId: undefined }) }));
    expect((await compare('user-1', 'beurre doux')).results).toHaveLength(0);
  });
});
