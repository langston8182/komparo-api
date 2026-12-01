import { config } from '../config/env';
import { NormalizedProduct } from '../domain/types';
import { ReceiptInput, ReceiptLine, ReceiptAnalysis, receiptLineToProduct, sanitizeAnalysis } from '../domain/receipts';
import { ReceiptModel, ReceiptQuotaModel } from '../models/receipt.model';
import { getReceiptReader, ReceiptMime } from '../receipts/reader';
import { Logger } from '../utils/logger';
import { Checker, HttpError } from '../utils/validation';

const DAY_MS = 86_400_000;
export const MAX_DOCUMENT_BYTES = 3_500_000;
/** Corps JSON maximal accepté pour l'analyse (document en base64). */
export const MAX_ANALYZE_BODY_BYTES = 5_000_000;
const MIME_TYPES: ReceiptMime[] = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const READ_TIMEOUT_MS = 24_000;
const SUM_TOLERANCE_EUR = 0.05;

/** Écart entre la somme des lignes et le total du ticket (0 si le total est inconnu : rien à comparer). */
function gap(a: ReceiptAnalysis): number {
  return a.total === null || !a.lines.length ? 0 : Math.abs(a.sumOfLines - a.total);
}

function startsWith(bytes: Buffer, signature: number[], offset = 0): boolean {
  return signature.every((b, i) => bytes[offset + i] === b);
}

/** Le type annoncé doit correspondre au contenu réel du fichier. */
export function matchesMime(bytes: Buffer, mime: ReceiptMime): boolean {
  switch (mime) {
    case 'image/jpeg':
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case 'image/png':
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]);
    case 'image/webp':
      return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8);
    case 'application/pdf':
      return startsWith(bytes, [0x25, 0x50, 0x44, 0x46]);
  }
}

export function validateAnalyzeInput(body: Record<string, any>): { mimeType: ReceiptMime; bytes: Buffer } {
  const c = new Checker();
  const mimeType = c.enum(body, 'mimeType', MIME_TYPES, true);
  const data = c.string(body, 'data', { required: true, trim: false });
  c.done();
  const bytes = Buffer.from(data!, 'base64');
  if (bytes.length === 0) throw new HttpError(400, 'Données invalides', { data: 'Contenu base64 vide ou invalide' });
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new HttpError(413, 'Document trop volumineux (3,5 Mo maximum)');
  if (!matchesMime(bytes, mimeType!)) throw new HttpError(400, 'Données invalides', { data: 'Le contenu ne correspond pas à mimeType' });
  return { mimeType: mimeType!, bytes };
}

/** Réserve une analyse du jour ; refuse au-delà du quota pour borner le coût du modèle. */
async function consumeDailyQuota(userId: string, now: Date): Promise<void> {
  const limit = config.receiptAnalysesPerDay;
  const day = now.toISOString().slice(0, 10);
  const quota: any = await ReceiptQuotaModel.findOneAndUpdate(
    { userId, day },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(now.getTime() + 3 * DAY_MS) } },
    { new: true, upsert: true },
  ).lean();
  if (quota.count > limit) {
    throw new HttpError(429, `Limite de ${limit} analyses de tickets par jour atteinte : réessayer demain`, { limit });
  }
}

export async function analyzeReceipt(
  userId: string,
  doc: { mimeType: ReceiptMime; bytes: Buffer },
  log: Logger,
  now = new Date(),
): Promise<ReceiptAnalysis & { reader: string }> {
  await consumeDailyQuota(userId, now);
  const reader = getReceiptReader();
  // Une seule échéance pour les deux lectures possibles : la Lambda ne dépasse pas ses 28 s.
  const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
  const attempt = async () => sanitizeAnalysis(await reader.read(doc, signal), now);

  let analysis: ReceiptAnalysis;
  try {
    analysis = await attempt();
  } catch (err: any) {
    log.error('receipt.read_failed', { reader: reader.id, name: err?.name, message: err?.message });
    throw new HttpError(502, 'Lecture du ticket impossible pour le moment : réessayer ou saisir les lignes à la main');
  }
  // Le modèle n'est pas parfaitement reproductible : si la somme des lignes ne retombe pas sur le total, une seconde lecture
  // retrouve souvent la ligne manquante. On garde la lecture la plus cohérente ; l'écart restant est signalé à l'utilisateur.
  if (gap(analysis) > SUM_TOLERANCE_EUR) {
    try {
      const second = await attempt();
      if (gap(second) < gap(analysis)) analysis = second;
      log.info('receipt.reread', { gapAfter: gap(analysis) });
    } catch (err: any) {
      log.warn('receipt.reread_failed', { name: err?.name, message: err?.message });
    }
  }
  log.info('receipt.analyzed', { reader: reader.id, lines: analysis.lines.length, warnings: analysis.warnings.length });
  return { ...analysis, reader: reader.id };
}

export function receiptToDto(doc: any) {
  return {
    id: String(doc._id),
    storeId: doc.storeId ?? null,
    merchant: doc.merchant ?? null,
    purchasedOn: doc.purchasedOn,
    total: doc.total ?? null,
    lines: (doc.lines ?? []).map((l: ReceiptLine) => ({ label: l.label, quantity: l.quantity, weightKg: l.weightKg ?? null, total: l.total })),
    createdAt: new Date(doc.createdAt).toISOString(),
  };
}

export async function saveReceipt(userId: string, input: ReceiptInput) {
  if ((await ReceiptModel.countDocuments({ userId })) >= config.maxReceiptsPerUser) {
    throw new HttpError(409, `Limite de ${config.maxReceiptsPerUser} tickets atteinte : en supprimer avant d'en ajouter`);
  }
  const doc = await ReceiptModel.create({ userId, ...input });
  return receiptToDto(doc.toObject());
}

export async function listReceipts(userId: string, limit: number) {
  const docs = await ReceiptModel.find({ userId }).sort({ purchasedOn: -1, createdAt: -1 }).limit(limit).lean();
  return docs.map(receiptToDto);
}

export async function deleteReceipt(userId: string, id: string): Promise<boolean> {
  if (!/^[a-f0-9]{24}$/i.test(id)) return false;
  const res = await ReceiptModel.deleteOne({ _id: id, userId });
  return res.deletedCount > 0;
}

/**
 * Offres issues des tickets de l'utilisateur pour les magasins demandés (dernier prix payé par libellé), sur la
 * période de validité des prix constatés. Strictement personnelles : filtrées par `userId`.
 */
export async function receiptOffers(userId: string, storeIds: string[], now: Date): Promise<NormalizedProduct[]> {
  const since = new Date(now.getTime() - config.openPricesMaxAgeDays * DAY_MS).toISOString().slice(0, 10);
  const docs: any[] = await ReceiptModel.find({ userId, storeId: { $in: storeIds }, purchasedOn: { $gte: since } })
    .sort({ purchasedOn: -1, createdAt: -1 })
    .limit(200)
    .lean();
  const seen = new Set<string>();
  const products: NormalizedProduct[] = [];
  for (const doc of docs) {
    const receipt = { id: String(doc._id), storeId: doc.storeId as string, purchasedOn: doc.purchasedOn as string, createdAt: new Date(doc.createdAt) };
    (doc.lines as ReceiptLine[]).forEach((line, index) => {
      const key = `${receipt.storeId}|${line.label.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      products.push(receiptLineToProduct(receipt, line, index));
    });
  }
  return products;
}
