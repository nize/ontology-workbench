import { GraphDBHttpRepository } from '../sparql/graphdbRepository.js';
import { FusekiRepository } from '../sparql/fusekiRepository.js';
import { OxigraphLocalRepository } from '../sparql/oxigraphLocalRepository.js';
import type { GraphStore } from '../sparql/graphStore.js';

export const WORKBENCH_STORE = Symbol('WORKBENCH_STORE');

/** Ontology credentials may be read-only. Only this repository receives updates. */
export function createWorkbenchStore(env: NodeJS.ProcessEnv = process.env): GraphStore {
  const driver = env.BACKEND_SPARQL_DRIVER?.toLowerCase() ?? 'graphdb';
  const timeoutMs = env.REQUEST_TIMEOUT_MS ? Number(env.REQUEST_TIMEOUT_MS) : undefined;
  if (env.WORKBENCH_GRAPHDB_ENDPOINT || env.DIAGRAMS_GRAPHDB_ENDPOINT || driver === 'graphdb') {
    return new GraphDBHttpRepository({
      endpoint: applicationGraphDBEndpoint(env),
      basicAuth: env.WORKBENCH_GRAPHDB_AUTH_BASIC ?? env.DIAGRAMS_GRAPHDB_AUTH_BASIC ?? env.GRAPHDB_AUTH_BASIC,
      timeoutMs
    });
  }
  if (driver === 'fuseki') {
    return new FusekiRepository({
      endpoint: stateEndpoint(env.DIAGRAMS_FUSEKI_ENDPOINT, env.FUSEKI_ENDPOINT),
      basicAuth: env.DIAGRAMS_FUSEKI_AUTH_BASIC ?? env.FUSEKI_AUTH_BASIC,
      timeoutMs
    });
  }
  if (driver === 'oxigraph') return new OxigraphLocalRepository();
  throw new Error(`Unknown workbench repository driver: ${driver}`);
}

export function applicationGraphDBEndpoint(env: NodeJS.ProcessEnv) {
  return stateEndpoint(env.WORKBENCH_GRAPHDB_ENDPOINT ?? env.DIAGRAMS_GRAPHDB_ENDPOINT, env.GRAPHDB_ENDPOINT);
}

function stateEndpoint(configured?: string, ontology?: string): string {
  const source = ontology?.replace(/\/+$/, '');
  const endpoint = configured?.replace(/\/+$/, '') ?? (source && `${source}-diagrams`);
  if (!endpoint || endpoint === source) {
    throw new Error('Workbench state requires a separate repository endpoint');
  }
  return endpoint;
}
