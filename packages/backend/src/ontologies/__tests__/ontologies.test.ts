import 'reflect-metadata';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { SavedDiagram } from '@acme/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../app.module.js';
import { WORKBENCH_STORE } from '../../state/store.js';
import { SavedDiagramsService } from '../../saved-diagrams/saved-diagrams.service.js';
import { OxigraphLocalRepository } from '../../sparql/oxigraphLocalRepository.js';
import { GraphStoreService } from '../../sparql/graphStore.service.js';
import { OntologyCatalog } from '../catalog.js';

const entries = [
  { id: 'finance', label: 'Finance', repository: 'fibo' },
  { id: 'enterprise', label: 'Enterprise', repository: 'acme' }
];
const workspace = 'urn:graphs:published';
const config = { defaultId: 'enterprise', ontologies: entries };
let dir: string;
let env: NodeJS.ProcessEnv;
let app: INestApplication;
let url: string;
const drawings = new OxigraphLocalRepository();

function ontology(label: string, language: string) {
  const store = new OxigraphLocalRepository();
  const data = `@prefix owl: <http://www.w3.org/2002/07/owl#> .
    @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
    <urn:concept> a owl:Class; rdfs:label "${label}"@en, "${label}"@${language} .
    <urn:individual> a <urn:concept>; rdfs:label "${label} example"@en .`;
  store.loadTurtle(data);
  store.loadTurtle(data, workspace);
  return store;
}

const snapshot = (label: string): SavedDiagram => ({
  version: 1, graph: { center: 'urn:concept', radius: 1, truncated: false,
    nodes: [{ id: 'n', iri: 'urn:concept', kind: 'class', label, isCenter: true }], edges: [] },
  positions: {}, expandedIds: [], hiddenIds: [], unfoldedIds: [], layoutPreferences: {},
  options: { uml: false, cardinalities: true }
});

async function json(path: string) {
  const res = await fetch(url + path);
  expect(res.status, path).toBe(200);
  return res.json();
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ontology-catalog-'));
  env = {
    GRAPHDB_ENDPOINT: 'http://graphdb:7200/repositories/fibo/',
    WORKBENCH_GRAPHDB_ENDPOINT: 'http://graphdb:7200/repositories/workbench',
    ONTOLOGY_CATALOG_FILE: join(dir, 'catalog.json'),
    DEFAULT_WORKSPACE: workspace
  };
  await writeFile(env.ONTOLOGY_CATALOG_FILE!, JSON.stringify(config));
  const fibo = ontology('Finance class', 'sv');
  const acme = ontology('Enterprise class', 'fr');
  const catalog = await OntologyCatalog.create(env, async e => e.GRAPHDB_ENDPOINT!.endsWith('/fibo') ? fibo : acme);
  expect(catalog.resolve('enterprise').defaultWorkspace).toBeUndefined();
  // Seed the state exactly as the previous backend did. The new default is intentionally different.
  await new SavedDiagramsService(drawings).save(snapshot('Original'), 'Old drawing', workspace);
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OntologyCatalog).useValue(catalog)
    .overrideProvider(WORKBENCH_STORE).useValue(drawings)
    .compile();
  app = module.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
});

afterAll(async () => {
  await app?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('curated ontology API', () => {
  it('only publishes curated IDs and labels and uses the configured default', async () => {
    expect(await json('/ontologies')).toEqual({ defaultId: 'enterprise', legacyOntologyId: 'finance',
      ontologies: entries.map(({ id, label }) => ({ id, label })) });
    expect((await json('/types/tree'))[0].label).toBe('Enterprise class');
  });

  it('isolates concurrent requests and warm caches with identical workspace and entity IRIs', async () => {
    async function read(id: string, label: string, lang: string) {
      const suffix = new URLSearchParams({ ontology: id, workspace });
      const [tree, filtered, individuals, search, languages, entity, diagram, overview] = await Promise.all([
        json(`/types/tree?${suffix}`), json(`/types/tree?filter=class&${suffix}`),
        json(`/types/individuals?class=urn:concept&${suffix}`),
        json(`/search?q=class&type=class&${suffix}`), json(`/languages?${suffix}`),
        json(`/entities/urn%3Aconcept?${suffix}`), json(`/diagram?center=urn:concept&${suffix}`),
        json(`/diagram/overview?method=pitch&${suffix}`)
      ]);
      expect(tree[0].label).toBe(label);
      expect(filtered[0].label).toBe(label);
      expect(individuals.items[0].label).toBe(`${label} example`);
      expect(search.hits.map((hit: { label: string }) => hit.label)).toEqual([label]);
      expect(languages.languages.map((x: { tag: string }) => x.tag).sort()).toEqual(['en', lang]);
      expect(entity.labels).toContainEqual({ value: label, language: 'en' });
      expect(diagram.nodes.find((n: { iri: string }) => n.iri === 'urn:concept').label).toBe(label);
      expect(overview.nodes[0].label).toBe(label);
    }
    for (let i = 0; i < 2; i++) await Promise.all([
      read('finance', 'Finance class', 'sv'), read('enterprise', 'Enterprise class', 'fr')
    ]);
  });

  it('keeps old drawings with their original repository and isolates names in the shared state store', async () => {
    expect(await json('/diagrams?ontology=finance')).toContain('Old drawing');
    expect(await json('/diagrams')).toEqual([]);
    const path = (id: string) => `/diagrams/by-name?name=Overview&workspace=${workspace}&ontology=${id}`;
    await Promise.all(entries.map(async e => {
      const res = await fetch(url + path(e.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot(e.label)) });
      expect(res.status).toBe(200);
    }));
    for (const e of entries) expect(await json(path(e.id))).toEqual(snapshot(e.label));
    expect(await json('/diagrams/by-name?ontology=finance&name=Old+drawing')).toEqual(snapshot('Original'));
    expect((await fetch(url + '/diagrams/by-name?ontology=enterprise&name=Old+drawing')).status).toBe(404);
  });

  it('does not expose a writable ontology store to browsing services', async () => {
    const reader = app.get(GraphStoreService);
    await expect(reader.update('')).rejects.toThrow('read-only');
    expect(reader).not.toBe(app.get(WORKBENCH_STORE));
  });

  it('persists shared application settings in the common workbench store without requiring an ontology parameter', async () => {
    expect(await json('/settings')).toEqual({ excludedAnnotations: [] });
    const updated = { excludedAnnotations: ['http://www.w3.org/2000/01/rdf-schema#isDefinedBy'] };
    const putRes = await fetch(url + '/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated)
    });
    expect(putRes.status).toBe(200);
    expect(await putRes.json()).toEqual(updated);
    expect(await json('/settings')).toEqual(updated);
    const props = await json(`/entities/annotation-properties?ontology=finance&workspace=${workspace}`);
    expect(props).toContainEqual({ iri: 'http://www.w3.org/2000/01/rdf-schema#label' });
  });

  it('rejects unknown, repeated and empty IDs on reads and writes without falling back', async () => {
    for (const [query, status] of [['ontology=workbench', 404], ['ontology=', 400], ['ontology=finance&ontology=enterprise', 400]] as const) {
      expect((await fetch(url + `/types/tree?${query}`)).status).toBe(status);
      expect((await fetch(url + `/diagrams/by-name?name=Invalid&${query}`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot('Invalid')) })).status).toBe(status);
    }
    expect(await json('/diagrams')).not.toContain('Invalid');
  });
});

describe('catalog configuration', () => {
  it.each([
    { defaultId: 'missing', ontologies: entries },
    { defaultId: 'finance', ontologies: [entries[0], entries[0]] },
    { defaultId: 'finance', ontologies: [entries[0], { ...entries[0], id: 'alias' }] },
    { defaultId: 'finance', ontologies: [{ ...entries[0], repository: 'workbench' }] },
    { defaultId: 'finance', ontologies: [{ ...entries[0], repository: '../other' }] },
    { defaultId: 'finance', ontologies: [] }
  ])('rejects invalid configuration before opening any repositories', async invalid => {
    const file = join(dir, 'invalid.json');
    await writeFile(file, JSON.stringify(invalid));
    const makeStore = vi.fn();
    await expect(OntologyCatalog.create({ ...env, ONTOLOGY_CATALOG_FILE: file }, makeStore)).rejects.toThrow();
    expect(makeStore).not.toHaveBeenCalled();
  });

  it('supports a single embedded store without a catalog and fails on a missing configured file', async () => {
    const catalog = await OntologyCatalog.create({ BACKEND_SPARQL_DRIVER: 'oxigraph' }, async () => drawings);
    expect(catalog.resolve(undefined).store).toBe(drawings);
    expect(catalog.publicCatalog.ontologies).toHaveLength(1);
    await expect(OntologyCatalog.create({ ...env, ONTOLOGY_CATALOG_FILE: join(dir, 'missing') })).rejects.toThrow();
  });
});
