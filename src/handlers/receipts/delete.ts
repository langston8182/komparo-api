import { deleteReceipt } from '../../services/receipts';
import { api, ok } from '../../utils/handler';
import { HttpError } from '../../utils/validation';

/** DELETE /v1/receipts/{receiptId} — supprime un ticket de l'utilisateur. */
export const handler = api(async ({ userId, params }) => {
  if (!(await deleteReceipt(userId, params.receiptId ?? ''))) throw new HttpError(404, 'Ticket introuvable');
  return ok({ deleted: true });
});
