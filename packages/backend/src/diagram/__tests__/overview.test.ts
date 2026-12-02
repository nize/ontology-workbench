import 'reflect-metadata';
import { describe, expect, it } from 'vitest';

import { EntitiesService } from '../../entities/entities.service.js';
import { GraphStoreService } from '../../sparql/graphStore.service.js';
import { OxigraphLocalRepository } from '../../sparql/oxigraphLocalRepository.js';
import { DiagramService } from '../diagram.service.js';
import { OverviewService, rankClasses } from '../overview.service.js';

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
    const graph = await overview.getOverview(workspace, 'sv');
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
    const graph = await overview.getOverview(workspace);
    expect(graph.nodes).toHaveLength(12);
    expect(graph.edges).toHaveLength(40);
    expect(graph.truncated).toBe(true);
    const ids = new Set(graph.nodes.map(n => n.id));
    expect(graph.edges.every(e => ids.has(e.source) && ids.has(e.target))).toBe(true);
    expect(graph.edges.some(e => e.kind === 'subClassOf')).toBe(true);
  });
});
