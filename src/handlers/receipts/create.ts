import { validateReceiptInput } from '../../domain/receipts';
import { saveReceipt } from '../../services/receipts';
import { api } from '../../utils/handler';
import { success } from '../../utils/response';

/** POST /v1/receipts — enregistre un ticket vérifié par l'utilisateur (privé). */
export const handler = api(async ({ userId, body }) => {
  const receipt = await saveReceipt(userId, validateReceiptInput(body));
  return success(201, receipt);
});
