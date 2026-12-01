/**
 * La source de vérité du contrat est docs/openapi.yaml (lisible, modifiable).
 * `npm run docs:openapi` en génère docs/openapi.json, embarqué dans la Lambda `GET /v1/openapi.json`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

const docs = join(__dirname, '..', 'docs');
const spec = load(readFileSync(join(docs, 'openapi.yaml'), 'utf8'));
writeFileSync(join(docs, 'openapi.json'), `${JSON.stringify(spec, null, 2)}\n`);
console.log('docs/openapi.json généré depuis docs/openapi.yaml');
