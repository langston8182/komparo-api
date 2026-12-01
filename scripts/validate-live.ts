/**
 * Validation de bout en bout SANS AWS : handlers réels, MongoDB en mémoire, sources réelles
 * (Nominatim + Open Prices). `npm run validate:live -- 48.897 2.325 3 "steak haché 5%" "lait demi-écrémé"`
 */
import { buildEvent, startInMemoryDatabase, stopInMemoryDatabase } from '../tests/helpers/setupTestDb';
import { handler as searchStores } from '../src/handlers/stores/search';
import { handler as compare } from '../src/handlers/products/compare';

async function main() {
  const [lat = '48.897', lon = '2.325', radius = '3', ...queries] = process.argv.slice(2);
  await startInMemoryDatabase();
  process.env.LOG_LEVEL = 'warn';
  try {
    let t = Date.now();
    const s = JSON.parse((await searchStores(buildEvent({ queryStringParameters: { latitude: lat, longitude: lon, radiusKm: radius } }))).body!);
    if (!s.stores) throw new Error(JSON.stringify(s));
    console.log(`MAGASINS : ${s.count} en ${Date.now() - t} ms`, s.warnings.length ? s.warnings : '');
    for (const st of s.stores) {
      const catalogs = st.catalogs.map((c: any) => `${c.collector}:${c.status}/${c.mapping}${c.merchantId ? `(${c.merchantId})` : ''}`).join(' ');
      console.log(`  ${st.storeId.padEnd(24)} ${st.name.slice(0, 30).padEnd(30)} ${String(st.distanceKm).padStart(5)} km  ${catalogs}`);
    }
    const ids = s.stores.map((x: any) => x.storeId).slice(0, 10);
    for (const q of queries.length ? queries : ['steak haché 5%']) {
      t = Date.now();
      const r = JSON.parse((await compare(buildEvent({ body: { query: q, storeIds: ids } }))).body!);
      const statuses = r.sources.reduce((a: Record<string, number>, x: any) => ((a[x.status] = (a[x.status] ?? 0) + 1), a), {});
      console.log(`\nRECHERCHE « ${q} » ${Date.now() - t} ms — catégorie=${r.query.category?.id ?? '-'} critères=${JSON.stringify(r.query.attributes)}`);
      console.log(`  résultats=${r.summary.resultCount} (équivalents ${r.summary.equivalentCount}, similaires ${r.summary.similarCount}, exclus ${r.summary.notComparableExcluded}) sources=${JSON.stringify(statuses)}`);
      for (const x of r.results.slice(0, 8)) {
        const norm = x.price.normalized ? `${x.price.normalized.value} ${x.price.normalized.label}` : '-';
        console.log(`  #${x.rank} ${x.match.level.padEnd(10)} ${x.storeId.padEnd(24)} ${x.name.slice(0, 40).padEnd(40)} ${String(x.price.effective).padStart(6)} €  ${norm.padEnd(16)} relevé ${x.source.observedAt}${x.source.stale ? ' (ancien)' : ''}  ${x.source.url}`);
      }
      console.log(r.cheapest ? `  LE MOINS CHER : ${r.cheapest.explanation}` : '  Aucun produit comparable trouvé');
      t = Date.now();
      await compare(buildEvent({ body: { query: q, storeIds: ids } }));
      console.log(`  2e appel (cache) : ${Date.now() - t} ms`);
    }
  } finally {
    await stopInMemoryDatabase();
  }
}

void main();
