import { storeToDto } from '../../mappers';
import { searchStores } from '../../services/stores';
import { api, ok } from '../../utils/handler';
import { validateStoreSearch } from '../../validators/komparo.validators';

/** GET /v1/stores?latitude=&longitude=&radiusKm=&chains=leclerc,carrefour,superu */
export const handler = api(async ({ query, log }) => {
  const input = validateStoreSearch(query);
  const out = await searchStores(input, log);
  return ok({
    query: input,
    count: out.stores.length,
    fromCache: out.fromCache,
    truncated: out.truncated,
    warnings: out.warnings,
    stores: out.stores.map(({ doc, distanceKm }) => storeToDto(doc, distanceKm)),
    attribution: '© les contributeurs d\'OpenStreetMap (ODbL)',
  });
});
