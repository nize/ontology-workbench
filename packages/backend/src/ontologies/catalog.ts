import { readFile } from 'node:fs/promises';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { OntologyCatalogResponse } from '@acme/shared';
import { applicationGraphDBEndpoint } from '../state/store.js';
import { createGraphStoreFromEnv } from '../sparql/factory.js';
import type { OntologyContext } from './context.js';

interface Entry {
  id: string;
  label: string;
  endpoint?: string;
  defaultWorkspace?: string;
  ownsLegacyState: boolean;
}

const safeId = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

function repositoryUrl(value: string) {
  const url = new URL(value);
  url.pathname = url.pathname.replace(/\/+$/, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.search || url.hash) {
    throw new Error('Expected an HTTP GraphDB repository endpoint without a query or fragment');
  }
  return url;
}

function readEntries(config: unknown, env: NodeJS.ProcessEnv): { defaultId: string; entries: Entry[] } {
  const driver = (env.BACKEND_SPARQL_DRIVER ?? 'graphdb').toLowerCase();
  if (config === undefined) {
    // All existing single-store installations work without a catalog.
    const last = env.GRAPHDB_ENDPOINT?.replace(/\/+$/, '').split('/').pop();
    const id = driver === 'graphdb' && last && safeId.test(last) ? last : 'default';
    return { defaultId: id, entries: [{ id, label: id === 'default' ? 'Local ontology' : id,
      defaultWorkspace: env.DEFAULT_WORKSPACE, ownsLegacyState: true }] };
  }
  if (driver !== 'graphdb' || !env.GRAPHDB_ENDPOINT) {
    throw new Error('A curated catalog requires the GraphDB driver and GRAPHDB_ENDPOINT');
  }
  if (!config || typeof config !== 'object' || !('ontologies' in config) ||
      !Array.isArray(config.ontologies) || !config.ontologies.length ||
      !('defaultId' in config) || typeof config.defaultId !== 'string') {
    throw new Error('Expected a non-empty ontologies array and a defaultId in the ontology catalog');
  }

  const original = repositoryUrl(env.GRAPHDB_ENDPOINT);
  if (!/\/repositories\/[^/]+$/.test(original.pathname)) throw new Error('Expected GRAPHDB_ENDPOINT to end with /repositories/<id>');
  const state = repositoryUrl(applicationGraphDBEndpoint(env));
  const ids = new Set<string>();
  const repositories = new Set<string>();
  const entries = config.ontologies.map((entry): Entry => {
    if (!entry || typeof entry.id !== 'string' || !safeId.test(entry.id) ||
        typeof entry.repository !== 'string' || !safeId.test(entry.repository) ||
        typeof entry.label !== 'string' || !entry.label.trim() ||
        (entry.defaultWorkspace !== undefined && typeof entry.defaultWorkspace !== 'string')) {
      throw new Error('Invalid ontology catalog entry. Supply an ID, a label and a repository ID');
    }
    if (ids.has(entry.id) || repositories.has(entry.repository)) throw new Error('Duplicate ontology ID or repository');
    ids.add(entry.id);
    repositories.add(entry.repository);
    const endpoint = new URL(entry.repository, original);
    if (endpoint.origin === state.origin && endpoint.pathname === state.pathname) {
      throw new Error('The workbench state repository cannot be listed as an ontology');
    }
    const ownsLegacyState = endpoint.pathname === original.pathname;
    return { id: entry.id, label: entry.label.trim(), endpoint: endpoint.href, ownsLegacyState,
      defaultWorkspace: entry.defaultWorkspace ?? (ownsLegacyState ? env.DEFAULT_WORKSPACE : undefined) };
  });
  if (!ids.has(config.defaultId)) throw new Error('The default ontology must be in the catalog');
  return { entries, defaultId: config.defaultId };
}

async function loadConfig(env: NodeJS.ProcessEnv): Promise<unknown> {
  const file = env.ONTOLOGY_CATALOG_FILE;
  if (!file && (env.BACKEND_SPARQL_DRIVER ?? 'graphdb').toLowerCase() !== 'graphdb') return undefined;
  try {
    return JSON.parse(await readFile(file ?? 'ontologies.local.json', 'utf8'));
  } catch (error) {
    if (!file && (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export class OntologyCatalog {
  private constructor(
    readonly publicCatalog: OntologyCatalogResponse,
    private readonly contexts: Map<string, OntologyContext>
  ) {}

  static async create(env: NodeJS.ProcessEnv = process.env, makeStore = createGraphStoreFromEnv) {
    const config = await loadConfig(env);
    const { defaultId, entries } = readEntries(config, env);
    const contexts = new Map<string, OntologyContext>();
    for (const { id, endpoint, defaultWorkspace, ownsLegacyState } of entries) {
      const store = await makeStore(endpoint ? { ...env, GRAPHDB_ENDPOINT: endpoint } : env);
      contexts.set(id, { id, store, ownsLegacyState, defaultWorkspace });
    }
    return new OntologyCatalog({
      defaultId,
      legacyOntologyId: entries.find(entry => entry.ownsLegacyState)?.id,
      ontologies: entries.map(({ id, label }) => ({ id, label }))
    }, contexts);
  }

  resolve(value: unknown): OntologyContext {
    const id = value === undefined ? this.publicCatalog.defaultId : value;
    if (typeof id !== 'string' || !safeId.test(id)) throw new BadRequestException('Expected one ontology ID');
    const context = this.contexts.get(id);
    if (!context) throw new NotFoundException('Unknown ontology');
    return context;
  }
}
