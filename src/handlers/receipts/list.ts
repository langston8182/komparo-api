import { listReceipts } from '../../services/receipts';
import { api, ok } from '../../utils/handler';
import { Checker } from '../../utils/validation';

/** GET /v1/receipts — tickets de l'utilisateur, du plus récent au plus ancien. */
export const handler = api(async ({ userId, query }) => {
  const c = new Checker();
  const limit = (c.numeric(query, 'limit', { min: 1, max: 50, integer: true }) ?? 20) as number;
  c.done();
  return ok({ receipts: await listReceipts(userId, limit) });
});
