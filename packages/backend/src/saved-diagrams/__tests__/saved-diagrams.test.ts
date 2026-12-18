import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SavedDiagram } from '@acme/shared';
import { OxigraphLocalRepository } from '../../sparql/oxigraphLocalRepository.js';
import { SavedDiagramsService } from '../saved-diagrams.service.js';
import { createWorkbenchStore } from '../../state/store.js';

const name = 'Order / Åtgärd "A" & {{name}}';
const state: SavedDiagram = {
  version: 1,
  graph: {
    center: 'urn:Order', radius: 1, truncated: false,
    nodes: [
      { id: 'a', iri: 'urn:Order', label: 'Order\n"1"', definition: 'A customer order.', isCenter: true, kind: 'class', neighbors: { direct: ['b'], inherited: ['c'] },
        attributes: [{ property: 'urn:orderId', label: 'order id', definition: 'Identifier of an order.', kind: 'exact', cardinality: 1 }] },
      { id: 'b', iri: 'urn:Product', label: 'Product', isCenter: false, kind: 'class' }
    ],
    edges: [{ id: 'c', source: 'a', target: 'b', property: 'urn:hasPart', kind: 'min', cardinality: 1,
      inverse: { property: 'urn:isPartOf', label: 'is part of' } }]
  },
  positions: { a: { x: 15, y: 20 } }, viewport: { x: -40, y: 1.5, zoom: 2 },
  expandedIds: ['a'], hiddenIds: ['b'], unfoldedIds: ['a'],
  options: { cardinalities: true, uml: true }, layoutPreferences: { 'urn:hasPart': 'down' }
};

describe('SavedDiagramsService', () => {
  it('round-trips the editor and atomically replaces a name within its own workspace', async () => {
    const repository = new OxigraphLocalRepository();
    const diagrams = new SavedDiagramsService(repository);
    await diagrams.save(state, name, 'urn:workspace:one');
    await diagrams.save(state, name, 'urn:workspace:two');
    const edited = { ...state, options: { ...state.options, showInherited: false, showIndirect: true },
      hiddenIds: [], omittedIds: ['b'], allRowIds: ['a'], positions: { b: { x: -8.5, y: 17 } } };
    await diagrams.save(edited, name, 'urn:workspace:one');
    const reader = new SavedDiagramsService(repository);
    expect(await reader.load(name, 'urn:workspace:one')).toEqual(edited);
    expect(await reader.load(name, 'urn:workspace:two')).toEqual(state);
    expect(await reader.list('urn:workspace:one')).toEqual([name]);
    expect(await reader.list('urn:workspace:elsewhere')).toEqual([]);
    await expect(reader.load(name, 'urn:workspace:elsewhere')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects invalid names and snapshots without replacing a previous save', async () => {
    const diagrams = new SavedDiagramsService(new OxigraphLocalRepository());
    await diagrams.save(state, name);
    await expect(diagrams.save(state, '   ')).rejects.toBeInstanceOf(BadRequestException);
    await expect(diagrams.save({ ...state, allRowIds: [1] }, name)).rejects.toBeInstanceOf(BadRequestException);
    await expect(diagrams.save({ ...state, omittedIds: [1] }, name)).rejects.toBeInstanceOf(BadRequestException);
    await expect(diagrams.save({ ...state, options: { ...state.options, showInherited: 'false' } }, name))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(diagrams.save({ ...state, version: 2 }, name)).rejects.toBeInstanceOf(BadRequestException);
    await expect(diagrams.save({ ...state, graph: { ...state.graph, nodes: [] } }, name))
      .rejects.toBeInstanceOf(BadRequestException);
    const edges = state.graph.edges.map(edge => ({ ...edge, inverse: { property: 'urn:isPartOf' } }));
    await expect(diagrams.save({ ...state, graph: { ...state.graph, edges } }, name))
      .rejects.toBeInstanceOf(BadRequestException);
    const nodes = state.graph.nodes.map(node => ({ ...node, neighbors: { direct: 'invalid', inherited: [] } }));
    await expect(diagrams.save({ ...state, graph: { ...state.graph, nodes } }, name))
      .rejects.toBeInstanceOf(BadRequestException);
    const badDefNodes = state.graph.nodes.map(node => ({ ...node, definition: 42 }));
    await expect(diagrams.save({ ...state, graph: { ...state.graph, nodes: badDefNodes } }, name))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(await diagrams.load(name)).toEqual(state);
  });

  it('retains the overview method with saved geometry and accepts overviews from before method selection', async () => {
    const diagrams = new SavedDiagramsService(new OxigraphLocalRepository());
    const legacy = { ...state, graph: { ...state.graph, center: '', radius: 0 } };
    const pitch = { ...legacy, graph: { ...legacy.graph, overviewMethod: 'pitch' } };
    await diagrams.save(legacy, 'legacy');
    await diagrams.save(pitch, 'pitch');
    expect(await diagrams.load('legacy')).toEqual(legacy);
    expect(await diagrams.load('pitch')).toEqual(pitch);
    await expect(diagrams.save({ ...legacy, graph: { ...legacy.graph, overviewMethod: 'bogus' } }, 'pitch'))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(await diagrams.load('pitch')).toEqual(pitch);
  });
});

describe('diagram repositories', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the explicit shared workbench store and its writer credential', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const store = createWorkbenchStore({
      GRAPHDB_ENDPOINT: 'http://graphdb:7200/repositories/acme',
      DIAGRAMS_GRAPHDB_ENDPOINT: 'http://graphdb:7200/repositories/previous',
      WORKBENCH_GRAPHDB_ENDPOINT: 'http://graphdb:7200/repositories/workbench',
      GRAPHDB_AUTH_BASIC: 'reader:test', WORKBENCH_GRAPHDB_AUTH_BASIC: 'writer:test'
    });
    await new SavedDiagramsService(store).save(state, name);
    expect(fetch).toHaveBeenCalledWith('http://graphdb:7200/repositories/workbench/statements',
      expect.objectContaining({ headers: expect.objectContaining({
        Authorization: `Basic ${Buffer.from('writer:test').toString('base64')}`
      }) }));
  });

  it('defaults to the shared sibling workbench GraphDB repository when no explicit state endpoint is set', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const diagrams = new SavedDiagramsService(createWorkbenchStore({
      GRAPHDB_ENDPOINT: 'http://graphdb:7200/repositories/ontology/',
      DIAGRAMS_GRAPHDB_AUTH_BASIC: 'writer:test'
    }));
    await diagrams.save(state, name);
    expect(fetch).toHaveBeenCalledWith(
      'http://graphdb:7200/repositories/workbench/statements',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/sparql-update',
          Authorization: `Basic ${Buffer.from('writer:test').toString('base64')}`
        }),
        body: expect.stringContaining('WITH <urn:ontology-workbench:diagram-workspace:')
      })
    );
  });

  it('continues to honor an explicit legacy DIAGRAMS_GRAPHDB_ENDPOINT override', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const diagrams = new SavedDiagramsService(createWorkbenchStore({
      GRAPHDB_ENDPOINT: 'http://graphdb:7200/repositories/ontology/',
      DIAGRAMS_GRAPHDB_ENDPOINT: 'http://graphdb:7200/repositories/ontology-diagrams',
      DIAGRAMS_GRAPHDB_AUTH_BASIC: 'writer:test'
    }));
    await diagrams.save(state, name);
    expect(fetch).toHaveBeenCalledWith(
      'http://graphdb:7200/repositories/ontology-diagrams/statements',
      expect.objectContaining({ method: 'POST' })
    );
  });
});
