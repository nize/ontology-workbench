import { GraphDBHttpRepository } from '../sparql/graphdbRepository.js';
import { FusekiRepository } from '../sparql/fusekiRepository.js';
import { OxigraphLocalRepository } from '../sparql/oxigraphLocalRepository.js';
import type { GraphStore } from '../sparql/graphStore.js';

export const DIAGRAM_STORE = Symbol('DIAGRAM_STORE');

/** Ontology credentials may be read-only. Only this repository receives updates. */
export function createDiagramStore(env: NodeJS.ProcessEnv = process.env): GraphStore {
  const driver = env.BACKEND_SPARQL_DRIVER?.toLowerCase() ?? 'graphdb';
  const timeoutMs = env.REQUEST_TIMEOUT_MS ? Number(env.REQUEST_TIMEOUT_MS) : undefined;
  if (env.DIAGRAMS_GRAPHDB_ENDPOINT || driver === 'graphdb') {
    return new GraphDBHttpRepository({
      endpoint: diagramEndpoint(env.DIAGRAMS_GRAPHDB_ENDPOINT, env.GRAPHDB_ENDPOINT),
      basicAuth: env.DIAGRAMS_GRAPHDB_AUTH_BASIC ?? env.GRAPHDB_AUTH_BASIC,
      timeoutMs
    });
  }
  if (driver === 'fuseki') {
    return new FusekiRepository({
      endpoint: diagramEndpoint(env.DIAGRAMS_FUSEKI_ENDPOINT, env.FUSEKI_ENDPOINT),
      basicAuth: env.DIAGRAMS_FUSEKI_AUTH_BASIC ?? env.FUSEKI_AUTH_BASIC,
      timeoutMs
    });
  }
  if (driver === 'oxigraph') return new OxigraphLocalRepository();
  throw new Error(`Unknown diagram repository driver: ${driver}`);
}

function diagramEndpoint(configured?: string, ontology?: string): string {
  const source = ontology?.replace(/\/+$/, '');
  const endpoint = configured?.replace(/\/+$/, '') ?? (source && `${source}-diagrams`);
  if (!endpoint || endpoint === source) {
    throw new Error('Named diagrams require a separate diagram repository endpoint');
  }
  return endpoint;
}
