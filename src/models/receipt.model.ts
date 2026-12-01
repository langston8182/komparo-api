import { Schema, model, models } from 'mongoose';

export interface IReceipt {
  userId: string;
  storeId: string | null;
  merchant: string | null;
  purchasedOn: string;
  total: number | null;
  lines: { label: string; quantity: number; weightKg: number | null; total: number }[];
}

/** Tickets de caisse validés par l'utilisateur : privés, jamais partagés entre utilisateurs. Aucune image n'est conservée. */
const ReceiptSchema = new Schema<IReceipt>(
  {
    userId: { type: String, required: true },
    storeId: { type: String, default: null },
    merchant: { type: String, default: null },
    purchasedOn: { type: String, required: true },
    total: { type: Number, default: null },
    lines: {
      type: [
        new Schema(
          {
            label: { type: String, required: true },
            quantity: { type: Number, required: true },
            weightKg: { type: Number, default: null },
            total: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true, collection: 'receipts' },
);

ReceiptSchema.index({ userId: 1, purchasedOn: -1 });
ReceiptSchema.index({ userId: 1, storeId: 1 });

export const ReceiptModel = models.Receipt || model<IReceipt>('Receipt', ReceiptSchema);

export interface IReceiptQuota {
  userId: string;
  day: string;
  count: number;
  expiresAt: Date;
}

/** Compteur quotidien d'analyses de tickets par utilisateur (protège le coût du modèle). Purge automatique (TTL). */
const ReceiptQuotaSchema = new Schema<IReceiptQuota>(
  {
    userId: { type: String, required: true },
    day: { type: String, required: true },
    count: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'receipt_quotas' },
);

ReceiptQuotaSchema.index({ userId: 1, day: 1 }, { unique: true });
ReceiptQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ReceiptQuotaModel = models.ReceiptQuota || model<IReceiptQuota>('ReceiptQuota', ReceiptQuotaSchema);
