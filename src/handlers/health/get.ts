import { api, ok } from '../../utils/handler';

export const handler = api(async () => ok({ status: 'ok', service: 'komparo-api', time: new Date().toISOString() }), { auth: false, db: false });
