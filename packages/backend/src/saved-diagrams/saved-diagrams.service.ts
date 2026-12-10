import { createHash } from 'node:crypto';
import {
  BadRequestException, Inject, Injectable, InternalServerErrorException, NotFoundException,
  PayloadTooLargeException
} from '@nestjs/common';
import type { SavedDiagram } from '@acme/shared';
import { ontologyContext, resolveWorkspace } from '../ontologies/context.js';
import type { GraphStore, SparqlBinding } from '../sparql/graphStore.js';
import { WORKBENCH_STORE } from '../state/store.js';
import { isSavedDiagram, MAX_SNAPSHOT_BYTES } from './snapshot.js';

const PREFIX = 'PREFIX wb: <urn:ontology-workbench:diagram:>';

// Digest keys also keep arbitrary workspace and diagram names out of SPARQL IRIs.
function key(kind: string, value: string): SparqlBinding {
  const digest = createHash('sha256').update(value).digest('hex');
  return { type: 'iri', value: `urn:ontology-workbench:${kind}:${digest}` };
}

function workspaceGraph(workspace?: string) {
  const value = resolveWorkspace(workspace) ?? '';
  const ontology = ontologyContext.getStore();
  return ontology && !ontology.ownsLegacyState
    ? key('ontology-diagram-workspace', JSON.stringify([ontology.id, value]))
    : key('diagram-workspace', value);
}

function diagramName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 128 || /[\u0000-\u001f\u007f]/u.test(name)) {
    throw new BadRequestException('Enter a diagram name of 1–128 characters on one line');
  }
  return name;
}

@Injectable()
export class SavedDiagramsService {
  constructor(@Inject(WORKBENCH_STORE) private readonly store: GraphStore) {}

  async list(workspace?: string): Promise<string[]> {
    const rows = await this.store.select(`${PREFIX}
      SELECT DISTINCT ?name WHERE { GRAPH {{scope}} { ?diagram wb:name ?name } } ORDER BY ?name
    `, { scope: workspaceGraph(workspace) });
    return rows.map(row => row.name.value);
  }

  async load(inputName?: string, workspace?: string): Promise<SavedDiagram> {
    const name = diagramName(inputName);
    const rows = await this.store.select(`${PREFIX}
      SELECT ?payload WHERE { GRAPH {{scope}} { {{diagram}} wb:state ?payload } }
    `, { scope: workspaceGraph(workspace), diagram: key('diagram', name) });
    if (!rows.length) throw new NotFoundException('Saved diagram not found');
    let payload: unknown;
    try {
      payload = JSON.parse(rows[0].payload.value);
    } catch {
      throw new InternalServerErrorException('Saved diagram contains unreadable data');
    }
    if (!isSavedDiagram(payload)) throw new InternalServerErrorException('Unsupported saved diagram format');
    return payload;
  }

  async save(state: unknown, inputName?: string, workspace?: string): Promise<{ name: string }> {
    const name = diagramName(inputName);
    if (!isSavedDiagram(state)) throw new BadRequestException('Invalid diagram snapshot');
    const payload = JSON.stringify(state);
    if (Buffer.byteLength(payload) > MAX_SNAPSHOT_BYTES) throw new PayloadTooLargeException();
    // A single SPARQL modify operation replaces the whole snapshot atomically.
    await this.store.update(`${PREFIX}
      WITH {{scope}}
      DELETE { {{diagram}} ?p ?o }
      INSERT { {{diagram}} wb:name {{name}} ; wb:state {{payload}} }
      WHERE { OPTIONAL { {{diagram}} ?p ?o } }
    `, { scope: workspaceGraph(workspace), diagram: key('diagram', name), name, payload });
    return { name };
  }
}
