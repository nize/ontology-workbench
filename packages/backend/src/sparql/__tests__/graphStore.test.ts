import 'reflect-metadata';

import { Test, type TestingModule } from '@nestjs/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';

import { FusekiRepository } from '../fusekiRepository.js';
import { GraphDBHttpRepository } from '../graphdbRepository.js';
import { EXPLICIT_STATEMENTS } from '../graphStore.js';
import { GraphStoreModule } from '../graphStore.module.js';
import { GraphStoreService } from '../graphStore.service.js';
import { OxigraphLocalRepository } from '../oxigraphLocalRepository.js';

const WORKSPACE_IRI = 'http://example.com/workspaces/test';
const PERSON_IRI = 'http://example.com/Person';
const KNOWS_IRI = 'http://example.com/knows';

let schemaTurtle: string;
let sampleDataTurtle: string;

describe('OxigraphLocalRepository', () => {
  beforeAll(async () => {
    schemaTurtle = await readFile(new URL('../../../fixtures/schema.ttl', import.meta.url), 'utf-8');
    sampleDataTurtle = await readFile(new URL('../../../fixtures/sample-data.ttl', import.meta.url), 'utf-8');
  });

  let testingModule: TestingModule;
  let graphStore: GraphStoreService;

  beforeEach(async () => {
    testingModule = await Test.createTestingModule({
      imports: [
        GraphStoreModule.forRootAsync({
          useFactory: async () => {
            const repository = new OxigraphLocalRepository();
            repository.loadTurtle(schemaTurtle, WORKSPACE_IRI);
            repository.loadTurtle(sampleDataTurtle, WORKSPACE_IRI);
            return repository;
          }
        })
      ]
    }).compile();

    graphStore = testingModule.get(GraphStoreService);
  });

  afterEach(async () => {
    await testingModule.close();
  });

  it('returns rows for a simple SELECT query', async () => {
    const rows = await graphStore.select(
      `SELECT ?person WHERE {
        GRAPH {{workspace}} {
          ?person a <${PERSON_IRI}> .
        }
      }`,
      {},
      WORKSPACE_IRI
    );

    const iris = rows.map((row) => row.person.value).sort();
    expect(iris).toEqual([
      'http://example.com/alice',
      'http://example.com/bob'
    ]);
  });

  it('persists data written via UPDATE statements', async () => {
    await graphStore.update(
      `INSERT DATA {
        GRAPH {{workspace}} {
          <http://example.com/charlie> a <${PERSON_IRI}> .
        }
      }`,
      {},
      WORKSPACE_IRI
    );

    const rows = await graphStore.select(
      `SELECT ?person WHERE {
        GRAPH {{workspace}} {
          ?person a <${PERSON_IRI}> .
        }
      }`,
      {},
      WORKSPACE_IRI
    );

    const iris = rows.map((row) => row.person.value).sort();
    expect(iris).toEqual([
      'http://example.com/alice',
      'http://example.com/bob',
      'http://example.com/charlie'
    ]);
  });

  it('constructs quads from matching patterns', async () => {
    const quads = await graphStore.construct(
      `CONSTRUCT {
        ?s <${KNOWS_IRI}> ?o .
      }
      WHERE {
        GRAPH {{workspace}} {
          ?s <${KNOWS_IRI}> ?o .
        }
      }`,
      {},
      WORKSPACE_IRI
    );

    expect(quads).toHaveLength(1);
    expect(quads[0]!.subject.value).toBe('http://example.com/alice');
    expect(quads[0]!.object.value).toBe('http://example.com/bob');
    expect(quads[0]!.graph?.value).toBe(WORKSPACE_IRI);
  });
});

describe('inference selection', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('requests explicit triples only for opted-in GraphDB SELECTs', async () => {
    const forms: URLSearchParams[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      forms.push(new URLSearchParams(String(init.body)));
      return Response.json({ results: { bindings: [] } });
    });
    const graphdb = new GraphDBHttpRepository({ endpoint: 'http://test/repositories/test' });
    const query = 'SELECT * WHERE { ?s ?p ?o }';
    await graphdb.select(query);
    await graphdb.select(query, {}, undefined, EXPLICIT_STATEMENTS);
    await new FusekiRepository({ endpoint: 'http://test/sparql' }).select(query, {}, undefined, EXPLICIT_STATEMENTS);
    expect(forms.map((form) => form.get('infer'))).toEqual([null, 'false', null]);
    expect(forms.every((form) => form.get('query') === query)).toBe(true);
  });
});
