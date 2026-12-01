import { api, ok } from '../../utils/handler';
import { analyzeReceipt, MAX_ANALYZE_BODY_BYTES, validateAnalyzeInput } from '../../services/receipts';

/** POST /v1/receipts/analyze — lit un ticket (photo ou PDF) sans rien enregistrer ; l'utilisateur le vérifie ensuite. */
export const handler = api(
  async ({ userId, body, log }) => {
    const doc = validateAnalyzeInput(body);
    return ok(await analyzeReceipt(userId, doc, log));
  },
  { maxBodyBytes: MAX_ANALYZE_BODY_BYTES },
);
