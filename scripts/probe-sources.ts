/**
 * Vérifie l'accessibilité réelle des sources (sans contournement) : `npm run probe:sources`.
 * À relancer périodiquement : si un site marchand devient accessible, son collecteur pourra être développé.
 */
import { COLLECTORS } from '../src/collectors/registry';
import { MerchantSiteCollector } from '../src/collectors/merchant-site.collector';
import { config } from '../src/config/env';

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function probe(url: string, userAgent = BROWSER_UA, headers: Record<string, string> = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, { headers: { 'User-Agent': userAgent, 'Accept-Language': 'fr-FR', ...headers }, signal: AbortSignal.timeout(15_000), redirect: 'follow' });
    const text = (await res.text()).slice(0, 1_000_000).toLowerCase();
    const protection = ['datadome', 'cloudflare', '_cf_chl', 'challenge-platform', 'captcha', 'akamai', 'perimeterx'].filter((m) => text.includes(m));
    return { url, status: res.status, ms: Date.now() - started, protection };
  } catch (err: any) {
    return { url, status: null, ms: Date.now() - started, protection: [], error: err?.message };
  }
}

async function main() {
  const rows = [];
  for (const c of COLLECTORS) {
    if (c instanceof MerchantSiteCollector) for (const url of c.probeUrls) rows.push({ collector: c.id, ...(await probe(url)) });
  }
  rows.push({ collector: 'leclerc-prospectus', ...(await probe('https://nos-catalogues-promos-v2-api.e.leclerc/26G126G/0533', config.userAgent, { Referer: 'https://nos-catalogues-promos-v2.e.leclerc/' })) });
  rows.push({ collector: 'open-prices', ...(await probe('https://prices.openfoodfacts.org/api/v1/prices?size=1', config.userAgent)) });
  rows.push({ collector: 'nominatim', ...(await probe('https://nominatim.openstreetmap.org/status?format=json', config.userAgent)) });
  console.table(rows);
}

if (require.main === module) void main();
