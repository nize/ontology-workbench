import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_OVERVIEW_SIZE, DEFAULT_OVERVIEW_METHOD, DEFAULT_LANGUAGE, pickByLanguage, overviewLimits, type OverviewSize, type DiagramEdge, type DiagramEdgeKind, type DiagramResponse, type OverviewMethod } from '@acme/shared';

import { EXPLICIT_STATEMENTS } from '../sparql/graphStore.js';
import { GraphStoreService } from '../sparql/graphStore.service.js';
import { DiagramService } from './diagram.service.js';
import { diagramId } from './diagram-id.js';
import { selectOverviewClasses, selectOverviewRelations, type Relation } from './overview-ranking.js';

const PREFIXES = `
  PREFIX owl: <http://www.w3.org/2002/07/owl#>
  PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  PREFIX skos: <http://www.w3.org/2004/02/skos/core#>`;

function fragment(iri: string) {
  return iri.split(/[#/:]/).pop() || iri;
}

@Injectable()
export class OverviewService {
  constructor(
    @Inject(GraphStoreService) private readonly store: GraphStoreService,
    @Inject(DiagramService) private readonly diagrams: DiagramService,
  ) {}

  async getOverview(workspace?: string, lang = DEFAULT_LANGUAGE, method: OverviewMethod = DEFAULT_OVERVIEW_METHOD, size: OverviewSize = DEFAULT_OVERVIEW_SIZE): Promise<DiagramResponse> {
    const limits = overviewLimits(size);
    const scope = (pattern: string) => workspace ? `GRAPH {{workspace}} { ${pattern} }` : pattern;
    const select = (fields: string, pattern: string) =>
      this.store.select(`${PREFIXES} SELECT DISTINCT ${fields} WHERE { ${scope(pattern)} }`, {}, workspace, EXPLICIT_STATEMENTS);
    const [classes, relationRows, propertyLabels, transitive] = await Promise.all([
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
      this.diagrams.transitiveProperties(workspace),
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
    const ranked = selectOverviewClasses(iris, relations, method, limits.nodes);
    const ids = new Map(ranked.map(iri => [iri, diagramId(['node', iri])]));
    const included = relations.filter(r => ids.has(r.source) && ids.has(r.target));
    const selected = selectOverviewRelations(ranked, included, method, limits.edges);
    const inverses = await this.diagrams.inverseProperties(
      [...new Set(selected.filter(r => r.kind !== 'subClassOf').map(r => r.property))], workspace, lang);
    const edges: DiagramEdge[] = selected.map(r => ({
      ...r, id: diagramId(['edge', r.source, r.property, r.target, r.kind, r.cardinality ?? '']),
      source: ids.get(r.source)!, target: ids.get(r.target)!,
      ...(transitive.has(r.property) ? { transitive: true } : {}),
      label: r.kind === 'subClassOf' ? 'subclass of' : label(r.property),
      ...(inverses.has(r.property) ? { inverse: inverses.get(r.property) } : {}),
    }));
    const nodes = await this.diagrams.enrichNodes(ranked.map(iri => ({
      iri, id: ids.get(iri)!, label: label(iri), kind: 'class', isCenter: false,
    })), workspace, lang);
    return { center: '', radius: 0, overviewMethod: method, overviewSize: size, nodes, edges, truncated: iris.size > nodes.length || included.length > edges.length };
  }
}
