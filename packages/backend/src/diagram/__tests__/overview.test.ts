import 'reflect-metadata';
import { describe, expect, it } from 'vitest';

import { EntitiesService } from '../../entities/entities.service.js';
import { GraphStoreService } from '../../sparql/graphStore.service.js';
import { OxigraphLocalRepository } from '../../sparql/oxigraphLocalRepository.js';
import { DiagramService } from '../diagram.service.js';
import { OverviewService } from '../overview.service.js';
import { OverviewController } from '../overview.controller.js';
import { rankClasses, selectOverviewClasses, selectOverviewRelations, type Relation } from '../overview-ranking.js';

const workspace = 'urn:workspace:overview';
const prefixes = `
  @prefix : <urn:test:> .
  @prefix owl: <http://www.w3.org/2002/07/owl#> .
  @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
`;

function services(turtle: string) {
  const repository = new OxigraphLocalRepository();
  repository.loadTurtle(prefixes + turtle, workspace);
  repository.loadTurtle(prefixes + ':Other a owl:Class .', 'urn:workspace:other');
  const store = new GraphStoreService(repository);
  const neighborhoods = new DiagramService(new EntitiesService(store), store);
  return { overview: new OverviewService(store, neighborhoods), neighborhoods };
}

describe('ontology overview', () => {
  it('marks explicitly transitive properties in overviews and neighborhoods, including unlabeled ones', async () => {
    const { overview, neighborhoods } = services(`
      :Part a owl:Class . :Whole a owl:Class .
      :componentOf a owl:ObjectProperty, owl:TransitiveProperty ; rdfs:domain :Part ; rdfs:range :Whole .
      :related a owl:ObjectProperty ; rdfs:domain :Part ; rdfs:range :Whole .`);
    const diagrams = [await overview.getOverview(workspace, 'en', 'hubs'), await neighborhoods.getDiagram('urn:test:Part', 1, workspace)];
    for (const diagram of diagrams) {
      expect(diagram.edges.find(e => e.property === 'urn:test:componentOf')?.transitive).toBe(true);
      expect(diagram.edges.find(e => e.property === 'urn:test:related')).toBeDefined();
      expect(diagram.edges.filter(e => e.transitive)).toHaveLength(1);
    }
  });

  it('names the inverse of a property in overviews and neighborhoods, wherever it is declared', async () => {
    const { overview, neighborhoods } = services(`
      :Part a owl:Class . :Whole a owl:Class .
      :has a owl:ObjectProperty ; rdfs:domain :Whole ; rdfs:range :Part ; owl:inverseOf :isPartOf .
      :isPartOf a owl:ObjectProperty ; rdfs:label "is part of"@en, "är del av"@sv .
      :usedBy a owl:ObjectProperty ; rdfs:domain :Part ; rdfs:range :Whole .
      :uses a owl:ObjectProperty ; owl:inverseOf :usedBy .
      :touches a owl:ObjectProperty, owl:SymmetricProperty ; rdfs:domain :Part ; rdfs:range :Whole .
      :made a owl:ObjectProperty ; rdfs:domain :Part ; rdfs:range :Whole ; owl:inverseOf [ a owl:ObjectProperty ] .`);
    const diagrams = [await overview.getOverview(workspace, 'sv', 'hubs'), await neighborhoods.getDiagram('urn:test:Part', 1, workspace, 'sv')];
    for (const { edges } of diagrams) {
      expect(Object.fromEntries(edges.map(e => [e.property, e.inverse]))).toEqual({
        'urn:test:has': { property: 'urn:test:isPartOf', label: 'är del av' },
        'urn:test:usedBy': { property: 'urn:test:uses', label: 'urn:test:uses' },
        'urn:test:touches': { property: 'urn:test:touches', label: 'urn:test:touches' },
        'urn:test:made': undefined
      });
    }
  });

  it('uses degree and shortest distance from a root, with deterministic ties and rootless cycles', () => {
    const classes = ['z', 'a', 'leaf', 'middle', 'hub', 'root', 'cycleA', 'cycleB'];
    const sub = (source: string, target: string) => ({ source, target, kind: 'subClassOf' as const, property: 'subclass' });
    const rel = (target: string) => ({ source: 'hub', target, kind: 'domainRange' as const, property: 'linked' });
    const relations = [sub('leaf', 'middle'), sub('middle', 'root'), sub('hub', 'root'), sub('cycleA', 'cycleB'), sub('cycleB', 'cycleA'),
      rel('a'), rel('z'), rel('middle'), rel('leaf'), rel('cycleB')];
    const result = rankClasses(classes, relations);
    expect(result.indexOf('root')).toBeLessThan(result.indexOf('middle'));
    expect(result.indexOf('hub')).toBeLessThan(result.indexOf('leaf'));
    expect(result.indexOf('a')).toBeLessThan(result.indexOf('z'));
    expect(result.indexOf('middle')).toBeLessThan(result.indexOf('cycleA'));
    expect(rankClasses([...classes].reverse(), [...relations].reverse())).toEqual(result);
  });

  it('reads labels in the requested language and preserves node and edge IDs when expanding an overview', async () => {
    const { overview, neighborhoods } = services(`
      :Parent a owl:Class ; rdfs:subClassOf :Parent ; rdfs:label "Parent"@en, "Förälder"@sv .
      :Child a owl:Class ; rdfs:subClassOf :Parent, [ a owl:Restriction ; owl:onProperty :knows ; owl:someValuesFrom :Parent ] .
      :knows a owl:ObjectProperty ; rdfs:label "knows"@en, "känner"@sv ; rdfs:domain :Child ; rdfs:range :Parent .`);
    const graph = await overview.getOverview(workspace, 'sv', 'hubs');
    expect(graph.nodes.map(n => n.iri).sort()).toEqual(['urn:test:Child', 'urn:test:Parent']);
    expect(graph.nodes.find(n => n.iri === 'urn:test:Parent')?.label).toBe('Förälder');
    expect(graph.edges.find(e => e.kind === 'some')?.label).toBe('känner');
    expect(graph.edges).toHaveLength(2);
    expect(graph.edges.every(e => e.source !== e.target)).toBe(true);
    expect(graph.truncated).toBe(false);
    const expanded = await neighborhoods.getDiagram('urn:test:Child', 1, workspace, 'sv');
    for (const node of graph.nodes) expect(expanded.nodes.find(n => n.iri === node.iri)?.id).toBe(node.id);
    for (const edge of graph.edges) expect(expanded.edges).toContainEqual(expect.objectContaining({
      id: edge.id, source: edge.source, target: edge.target, kind: edge.kind,
    }));
    expect((await overview.getOverview('urn:workspace:empty')).nodes).toEqual([]);
  });

  it('limits dense graphs to 12 ranked classes and 40 relationships with both endpoints present', async () => {
    const classes = Array.from({ length: 14 }, (_, i) => `:C${i} a owl:Class .`);
    const relations = Array.from({ length: 44 }, (_, i) => `:uses${i} a owl:ObjectProperty ; rdfs:domain :C1 ; rdfs:range :C0 .`);
    const { overview } = services([...classes, ...relations, ':C1 rdfs:subClassOf :C0 .'].join('\n'));
    const graph = await overview.getOverview(workspace, 'en', 'hubs', '12');
    expect(graph.nodes).toHaveLength(12);
    expect(graph.edges).toHaveLength(40);
    expect(graph.truncated).toBe(true);
    const ids = new Set(graph.nodes.map(n => n.id));
    expect(graph.edges.every(e => ids.has(e.source) && ids.has(e.target))).toBe(true);
    expect(graph.edges.some(e => e.kind === 'subClassOf')).toBe(true);
  });

  it('applies each overview size to both classes and relationships', async () => {
    const classes = Array.from({ length: 121 }, (_, i) => `:C${i} a owl:Class .`);
    // Make a clique large enough to hit the edge cap at every pitch size.
    const relations = classes.slice(0, 40).flatMap((_, i) =>
      Array.from({ length: i }, (_, j) => `:C${i} rdfs:subClassOf :C${j} .`));
    const api = new OverviewController(services([...classes, ...relations].join('\n')).overview);
    for (const method of ['pitch', 'hubs', 'pagerank']) {
      for (const [size, edges] of [['12', 40], ['24', 80], ['60', 200], ['120', 400]] as const) {
        const graph = await api.getOverview(workspace, 'en', method, size);
        expect(graph.overviewSize).toBe(size);
        expect(graph.nodes).toHaveLength(Number(size));
        expect(graph.edges).toHaveLength(edges);
      }
    }
    expect(() => api.getOverview(workspace, 'en', 'pitch', '100')).toThrow('overview size');
  });

  it('uses the requested method and workspace, preserves directed declarations and accepts older clients', async () => {
    const { overview } = services(`
      :Loan a owl:Class ; rdfs:label "Lån"@sv .
      :Amount a owl:Class . :Currency a owl:Class .
      :principal rdfs:domain :Loan ; rdfs:range :Amount .
      :denomination rdfs:domain :Amount ; rdfs:range :Currency .`);
    const api = new OverviewController(overview);
    for (const method of ['pitch', 'pagerank', 'hubs'] as const) {
      const graph = await api.getOverview(workspace, 'sv', method);
      expect(graph.overviewMethod).toBe(method);
      expect(graph.nodes).toHaveLength(3);
      const labels = new Map(graph.nodes.map(n => [n.id, n.label]));
      expect(graph.edges.map(e => [labels.get(e.source), e.label, labels.get(e.target)])).toContainEqual(['Lån', 'principal', 'Amount']);
      expect((await api.getOverview('urn:workspace:empty', 'en', method)).nodes).toEqual([]);
    }
    expect(await api.getOverview(workspace)).toMatchObject({ overviewMethod: 'pitch', overviewSize: '24' });
    expect(() => api.getOverview(workspace, 'en', 'other')).toThrow('Unknown overview method');
  });
});

const link = (source: string, target: string, property = 'related'): Relation => ({ source, target, property, kind: 'domainRange' });

describe('overview selection', () => {
  it('ranks influential classes by distinct class neighbors, including cyclic and isolated graphs', () => {
    const classes = new Set(['hub', 'a', 'b', 'c', 'd', 'x', 'y', 'isolate']);
    const rings = [link('a', 'hub'), link('b', 'hub'), link('hub', 'c'), link('hub', 'd'), link('c', 'd'), link('x', 'y')];
    const noisy = [...rings, ...Array.from({ length: 60 }, (_, i) => link('x', 'y', 'p' + i)), link('x', 'x'), link('x', 'non-class')];
    const result = selectOverviewClasses(classes, rings, 'pagerank', classes.size);
    expect(result[0]).toBe('hub');
    expect(result.at(-1)).toBe('isolate');
    expect(selectOverviewClasses(new Set([...classes].reverse()), noisy.reverse(), 'pagerank', classes.size)).toEqual(result);
    expect(selectOverviewClasses(classes, noisy, 'hubs', 1)).toEqual(['x']);
    expect(selectOverviewClasses(new Set(['b', 'a']), [], 'pagerank', 2)).toEqual(['a', 'b']);
    const path = [link('one', 'z'), link('z', 'a'), link('a', 'y'), link('y', 'two')];
    const alongPath = selectOverviewClasses(new Set(['one', 'z', 'a', 'y', 'two']), path, 'pagerank', 5);
    // Both have degree two. Their neighbors distribute different amounts of rank to them.
    expect(alongPath.indexOf('z')).toBeLessThan(alongPath.indexOf('a'));
  });

  it('spends places on the actual connector between two representative classes', () => {
    const relations = [...Array.from({ length: 5 }, (_, i) => link('a:Hub', 'a:Leaf' + i, 'a:p' + i)),
      ...Array.from({ length: 5 }, (_, i) => link('b:Hub', 'b:Leaf' + i, 'b:q' + i)),
      link('a:Hub', 'a:Connector'), link('a:Connector', 'b:Hub')];
    const classes = new Set(relations.flatMap(r => [r.source, r.target]));
    const selected = selectOverviewClasses(classes, relations, 'pitch', 3);
    expect(selected).toEqual(['a:Hub', 'a:Connector', 'b:Hub']);
    expect(selectOverviewClasses(new Set([...classes].reverse()), [...relations].reverse(), 'pitch', 3)).toEqual(selected);
    expect(selectOverviewClasses(classes, relations, 'pitch', 2)).toHaveLength(2);
    const visible = relations.filter(r => selected.includes(r.source) && selected.includes(r.target));
    const crowded = [...visible, ...Array.from({ length: 20 }, (_, i) => link('a:Hub', 'a:Connector', 'p' + i)),
      link('b:Hub', 'b:Hub')];
    const edges = selectOverviewRelations(selected, crowded, 'pitch', 2);
    expect(edges.map(r => [r.source, r.target])).toEqual([['a:Hub', 'a:Connector'], ['a:Connector', 'b:Hub']]);
    expect(edges.every(r => crowded.includes(r))).toBe(true);
  });

  it('keeps disconnected topics separate and handles classes without usable paths', () => {
    const relations = [link('a:Class', 'a:Member'), link('b:Class', 'b:Member'), link('z:Self', 'z:Self')];
    const classes = new Set([...relations.flatMap(r => [r.source, r.target]), 'i:Isolate']);
    const selected = selectOverviewClasses(classes, relations, 'pitch', 6);
    expect(new Set(selected)).toEqual(classes);
    expect(selectOverviewRelations(selected, [...relations], 'pitch', 40)).toEqual(expect.arrayContaining(relations));
    const short = selectOverviewClasses(classes, relations, 'pitch', 3);
    expect(short).toEqual(expect.arrayContaining(['a:Class', 'b:Class']));
    expect(selectOverviewClasses(new Set(), relations, 'pitch', 12)).toEqual([]);
    expect(selectOverviewClasses(new Set(['b', 'a']), [], 'pitch', 1)).toEqual(['a']);
  });
});
