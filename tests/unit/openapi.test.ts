import SwaggerParser from '@apidevtools/swagger-parser';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

const docs = join(__dirname, '..', '..', 'docs');
const read = (f: string) => readFileSync(join(docs, f), 'utf8');

describe('contrat OpenAPI', () => {
  it('docs/openapi.yaml est une spécification OpenAPI 3 valide (références résolues)', async () => {
    const api: any = await SwaggerParser.validate(join(docs, 'openapi.yaml'));
    expect(api.openapi).toMatch(/^3\./);
  });

  it('docs/openapi.json (servi par la Lambda) est identique au YAML : lancer npm run docs:openapi', () => {
    expect(JSON.parse(read('openapi.json'))).toEqual(load(read('openapi.yaml')));
  });

  it('documente chaque route déclarée dans serverless.yml', () => {
    const api: any = load(read('openapi.yaml'));
    const yml = readFileSync(join(__dirname, '..', '..', 'serverless.yml'), 'utf8');
    const routes = [...yml.matchAll(/httpApi:\s*\{\s*path:\s*'?([^',\s]+)'?,\s*method:\s*(\w+)\s*\}/g)].map((m) => [m[1], m[2]]);
    expect(routes.length).toBeGreaterThan(5);
    for (const [path, method] of routes) expect(api.paths[path]?.[method]).toBeDefined();
  });
});
