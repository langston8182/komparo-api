import { storeToDto } from '../../mappers';
import { StoreModel } from '../../models/store.model';
import { api, ok } from '../../utils/handler';
import { HttpError } from '../../utils/validation';
import { validateStoreId } from '../../validators/komparo.validators';

/** GET /v1/stores/{storeId} */
export const handler = api(async ({ params }) => {
  const storeId = validateStoreId(params);
  const doc = await StoreModel.findOne({ storeId }).lean();
  if (!doc) throw new HttpError(404, 'Magasin introuvable');
  return ok(storeToDto(doc));
});
