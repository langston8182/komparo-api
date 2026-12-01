import { COLLECTORS } from '../../collectors/registry';
import { api, ok } from '../../utils/handler';

/** GET /v1/sources — sources de prix et leur disponibilité. */
export const handler = api(
  async () =>
    ok({
      sources: COLLECTORS.map((c) => ({
        collector: c.id,
        label: c.label,
        kind: c.kind,
        chains: c.chains,
        ...c.availability(),
      })),
    }),
  { db: false },
);
