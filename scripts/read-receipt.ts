/**
 * Essai de lecture d'un ticket par Amazon Bedrock, sans rien enregistrer :
 *   npx ts-node scripts/read-receipt.ts chemin/ticket.(jpg|png|webp|pdf)
 * Utilise les identifiants AWS de l'environnement (région BEDROCK_REGION, sinon eu-west-3).
 */
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { sanitizeAnalysis } from '../src/domain/receipts';
import { BedrockReceiptReader, ReceiptMime } from '../src/receipts/reader';

const MIME: Record<string, ReceiptMime> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };

(async () => {
  const file = process.argv[2];
  const mimeType = file ? MIME[extname(file).toLowerCase()] : undefined;
  if (!file || !mimeType) throw new Error('Usage : ts-node scripts/read-receipt.ts ticket.(jpg|png|webp|pdf)');
  const raw = await new BedrockReceiptReader().read({ mimeType, bytes: readFileSync(file) });
  console.log('Réponse brute du modèle :\n', JSON.stringify(raw, null, 2));
  console.log('\nAprès contrôle :\n', JSON.stringify(sanitizeAnalysis(raw), null, 2));
})().catch((err) => {
  console.error(`${err?.name ?? 'Error'}: ${err?.message}`);
  process.exit(1);
});
