import { canonicalSort } from '../../domain/constants';
import { compareProducts } from '../../services/comparison';
import { mongoResultCache } from '../../services/search-cache';
import { api, ok } from '../../utils/handler';
import { validateCompare } from '../../validators/komparo.validators';

/** POST /v1/products/compare */
export const handler = api(async ({ body, log, userId }) => {
  const input = validateCompare(body);
  const result = await compareProducts({ ...input, sortBy: canonicalSort(input.sortBy), userId }, { log, cache: mongoResultCache });
  return ok(result);
});
