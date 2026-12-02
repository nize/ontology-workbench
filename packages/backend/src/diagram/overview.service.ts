import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_LANGUAGE, pickByLanguage, type DiagramEdge, type DiagramEdgeKind, type DiagramResponse } from '@acme/shared';

import { EXPLICIT_STATEMENTS } from '../sparql/graphStore.js';
import { GraphStoreService } from '../sparql/graphStore.service.js';
import { DiagramService } from './diagram.service.js';
import { diagramId } from './diagram-id.js';

const PREFIXES = `
  PREFIX owl: <http://www.w3.org/2002/07/owl#>
  PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  PREFIX skos: <http://www.w3.org/2004/02/skos/core#>`;
const NODE_LIMIT = 12;
const EDGE_LIMIT = 40;

interface Relation {
  source: string;
  target: string;
  property: string;
  kind: DiagramEdgeKind;
  cardinality?: number;
}

const compareIri = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

// Shortest distance from any root handles multiple inheritance. Classes in
// rootless cycles still compete on degree and receive no hierarchy bonus.
export function rankClasses(classes: Iterable<string>, relations: Relation[]): string[] {
  const iris = new Set(classes);
  const degree = new Map<string, number>();
  const children = new Map<string, Set<string>>();
  const hasParent = new Set<string>();
  for (const { source, target, kind } of relations) {
    degree.set(source, (degree.get(source) ?? 0) + 1);
    if (source !== target) degree.set(target, (degree.get(target) ?? 0) + 1);
    if (kind === 'subClassOf' && source !== target && iris.has(target)) {
      hasParent.add(source);
      if (!children.has(target)) children.set(target, new Set());
      children.get(target)!.add(source);
    }
  }
  const queue = [...iris].filter(iri => !hasParent.has(iri));
  const depth = new Map(queue.map(iri => [iri, 0]));
  for (let i = 0; i < queue.length; i++) {
    for (const child of children.get(queue[i]) ?? []) {
      if (!depth.has(child)) {
        depth.set(child, depth.get(queue[i])! + 1);
        queue.push(child);
      }
    }
  }
  const score = (iri: string) => Math.log2(1 + (degree.get(iri) ?? 0)) + 2 / (1 + (depth.get(iri) ?? Infinity));
  return [...iris].sort((a, b) => score(b) - score(a) || compareIri(a, b));
}

function fragment(iri: string) {
  return iri.split(/[#/:]/).pop() || iri;
}

@Injectable()
export class OverviewService {
  constructor(
    @Inject(GraphStoreService) private readonly store: GraphStoreService,
    @Inject(DiagramService) private readonly diagrams: DiagramService,
  ) {}

  async getOverview(workspace?: string, lang = DEFAULT_LANGUAGE): Promise<DiagramResponse> {
    const scope = (pattern: string) => workspace ? `GRAPH {{workspace}} { ${pattern} }` : pattern;
    const select = (fields: string, pattern: string) =>
      this.store.select(`${PREFIXES} SELECT DISTINCT ${fields} WHERE { ${scope(pattern)} }`, {}, workspace, EXPLICIT_STATEMENTS);
    const [classes, relationRows, propertyLabels] = await Promise.all([
      select('?class ?label', `VALUES ?type { owl:Class rdfs:Class } ?class a ?type . FILTER(isIRI(?class))
        OPTIONAL { ?class rdfs:label|skos:prefLabel ?label }`),
      select('?source ?property ?target ?kind ?cardinality', `
        { ?source rdfs:subClassOf ?target . FILTER(?source != ?target) BIND(rdfs:subClassOf AS ?property) BIND("subClassOf" AS ?kind) }
        UNION { ?property rdfs:domain ?source ; rdfs:range ?target . BIND("domainRange" AS ?kind) }
        UNION { ?source rdfs:subClassOf ?r . ?r owl:onProperty ?property .
          { VALUES (?predicate ?kind) { (owl:someValuesFrom "some") (owl:allValuesFrom "all") (owl:hasValue "hasValue") }
            ?r ?predicate ?target }
          UNION { VALUES (?predicate ?kind) { (owl:minQualifiedCardinality "min") (owl:maxQualifiedCardinality "max") (owl:qualifiedCardinality "exact") }
            ?r ?predicate ?cardinality ; owl:onClass|owl:onDataRange ?target }
        }
        FILTER(isIRI(?source) && isIRI(?target) && isIRI(?property))
      `),
      select('?property ?label', `{ ?property rdfs:domain ?domain } UNION { ?r owl:onProperty ?property }
        ?property rdfs:label|skos:prefLabel ?label`),
    ]);
    const iris = new Set(classes.map(row => row.class.value));
    const labels = new Map<string, Array<{ value: string; language?: string }>>();
    for (const row of [...classes, ...propertyLabels]) {
      const iri = (row.class ?? row.property).value;
      if (row.label?.type !== 'literal') continue;
      if (!labels.has(iri)) labels.set(iri, []);
      labels.get(iri)!.push(row.label);
    }
    const label = (iri: string) => pickByLanguage(labels.get(iri) ?? [], lang)?.value ?? fragment(iri);
    const candidates: Relation[] = relationRows.map(row => ({
      source: row.source.value, target: row.target.value, property: row.property.value,
      kind: row.kind.value as DiagramEdgeKind,
      cardinality: row.cardinality ? Number(row.cardinality.value) : undefined,
    }));
    // A restriction supplies more information about the same connection than
    // its property declaration. Count and draw it once, as in a neighborhood.
    const endpoints = (r: Relation) => JSON.stringify([r.source, r.property, r.target]);
    const restricted = new Set(candidates.filter(r => r.kind !== 'subClassOf' && r.kind !== 'domainRange').map(endpoints));
    const relations = candidates.filter(r => r.kind !== 'domainRange' || !restricted.has(endpoints(r)));
    const ranked = rankClasses(iris, relations).slice(0, NODE_LIMIT);
    const ids = new Map(ranked.map(iri => [iri, diagramId(['node', iri])]));
    const included = relations.filter(r => ids.has(r.source) && ids.has(r.target));
    // Keep the hierarchy readable when a dense overview reaches the edge budget.
    included.sort((a, b) => Number(b.kind === 'subClassOf') - Number(a.kind === 'subClassOf')
      || compareIri(a.source, b.source) || compareIri(a.target, b.target)
      || compareIri(a.property, b.property) || compareIri(a.kind, b.kind) || (a.cardinality ?? 0) - (b.cardinality ?? 0));
    const edges: DiagramEdge[] = included.slice(0, EDGE_LIMIT).map(r => ({
      ...r, id: diagramId(['edge', r.source, r.property, r.target, r.kind, r.cardinality ?? '']),
      source: ids.get(r.source)!, target: ids.get(r.target)!,
      label: r.kind === 'subClassOf' ? 'subclass of' : label(r.property),
    }));
    const nodes = await this.diagrams.enrichNodes(ranked.map(iri => ({
      iri, id: ids.get(iri)!, label: label(iri), kind: 'class', isCenter: false,
    })), workspace, lang);
    return { center: '', radius: 0, nodes, edges, truncated: iris.size > NODE_LIMIT || included.length > EDGE_LIMIT };
  }
}
