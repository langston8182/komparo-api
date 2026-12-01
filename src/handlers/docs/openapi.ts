import spec from '../../../docs/openapi.json';
import { api, ok } from '../../utils/handler';

/** GET /v1/openapi.json — documentation OpenAPI (publique). */
export const handler = api(async () => ok(spec), { auth: false, db: false });
