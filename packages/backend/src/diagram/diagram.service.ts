import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { diagramId } from './diagram-id.js';

import {
  compareByLanguage,
  DEFAULT_LANGUAGE,
  DiagramAttribute,
  DiagramEdge,
  DiagramEdgeKind,
  DiagramNode,
  DiagramNodeKind,
  DiagramResponse,
  languageRank,
  pickByLanguage
} from '@acme/shared';

import { type ClassMetadata, EntitiesService, type Restriction } from '../entities/entities.service.js';
import { GraphStoreService } from '../sparql/graphStore.service.js';
import { EXPLICIT_STATEMENTS, type SparqlParams, type SparqlRow } from '../sparql/graphStore.js';
import { individualFilter, individualMembership, NON_CLASS_TYPES } from '../sparql/individuals.js';

export const DIAGRAM_MAX_EDGES = 'DIAGRAM_MAX_EDGES';
const DEFAULT_MAX_EDGES = 50;
export const DIAGRAM_MAX_INDIVIDUALS_PER_CLASS = 'DIAGRAM_MAX_INDIVIDUALS_PER_CLASS';
const DEFAULT_MAX_INDIVIDUALS_PER_CLASS = 10;

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SUBCLASS_OF = 'http://www.w3.org/2000/01/rdf-schema#subClassOf';
const SKOS_DEFINITION = 'http://www.w3.org/2004/02/skos/core#definition';
const FIXED_LABELS = new Map([[RDF_TYPE, 'instance of'], [SUBCLASS_OF, 'subclass of']]);

// Predicates linking two resources that are bookkeeping rather than relations.
const ASSERTION_EXCLUDED_PREDICATES = [
  RDF_TYPE,
  'http://www.w3.org/2000/01/rdf-schema#isDefinedBy',
  'http://www.w3.org/2000/01/rdf-schema#seeAlso'
];
const ASSERTION_PREDICATE_FILTER =
  `FILTER(?property NOT IN (${ASSERTION_EXCLUDED_PREDICATES.map((iri) => `<${iri}>`).join(', ')}))`;

const CLASS_INSTANCES_QUERY = `
  SELECT DISTINCT ({{entity}} AS ?entity) ?ind
  WHERE {
    {{graphStart}}
      ${individualMembership('?ind', '{{entity}}')}
      ${individualFilter('ind')}
    {{graphEnd}}
  }
  ORDER BY ?ind
  LIMIT {{limit}}
`;

const INDIVIDUAL_TYPES_QUERY = `
  SELECT DISTINCT ?entity ?type WHERE {
    {{graphStart}}
      VALUES ?entity { {{iris}} }
      ${individualMembership('?entity', '?type')}
      FILTER(isIRI(?type))
    {{graphEnd}}
  }
  ORDER BY ?entity ?type
`;

const OUTGOING_ASSERTIONS_QUERY = `
  SELECT DISTINCT ?entity ?property ?target
  WHERE {
    {{graphStart}}
      VALUES ?entity { {{iris}} }
      ?entity ?property ?target .
      ${ASSERTION_PREDICATE_FILTER}
      ${individualFilter('target')}
    {{graphEnd}}
  }
`;

const INCOMING_ASSERTIONS_QUERY = `
  SELECT DISTINCT ?entity ?source ?property
  WHERE {
    {{graphStart}}
      VALUES ?entity { {{iris}} }
      ?source ?property ?entity .
      ${ASSERTION_PREDICATE_FILTER}
      ${individualFilter('source')}
    {{graphEnd}}
  }
`;

const CLASS_NEIGHBORS_QUERY = `
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  SELECT DISTINCT ?entity ?source ?target ?property WHERE {
    {{graphStart}}
      VALUES ?entity { {{iris}} }
      {
        ?entity rdfs:subClassOf ?target .
        BIND(?entity AS ?source)
      } UNION {
        ?source rdfs:subClassOf ?entity .
        BIND(?entity AS ?target)
      } UNION {
        ?property rdfs:range ?entity ; rdfs:domain ?source .
        BIND(?entity AS ?target)
      }
      FILTER(isIRI(?source) && isIRI(?target))
      FILTER(BOUND(?property) || ?source != ?target)
    {{graphEnd}}
  }
  ORDER BY ?entity ?source ?target ?property
`;

const LABEL_QUERY = `
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
  SELECT DISTINCT ?entity ?label WHERE {
    {{graphStart}}
      VALUES ?entity { {{iris}} }
      ?entity (rdfs:label|skos:prefLabel) ?label .
      FILTER(isLiteral(?label))
    {{graphEnd}}
  }
`;

const DEFINITION_QUERY = `
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
  SELECT DISTINCT ?entity ?predicate ?definition WHERE {
    {{graphStart}}
      VALUES ?entity { {{iris}} }
      VALUES ?predicate { skos:definition rdfs:comment }
      ?entity ?predicate ?definition .
      FILTER(isLiteral(?definition))
    {{graphEnd}}
  }
`;

const INVERSE_PROPERTIES_QUERY = `
  SELECT DISTINCT ?entity ?inverse WHERE {
    {{graphStart}}
      VALUES ?entity { {{iris}} }
      { ?entity <http://www.w3.org/2002/07/owl#inverseOf> ?inverse }
      UNION { ?inverse <http://www.w3.org/2002/07/owl#inverseOf> ?entity }
      UNION {
        ?entity a <http://www.w3.org/2002/07/owl#SymmetricProperty> .
        BIND(?entity AS ?inverse)
      }
      FILTER(isIRI(?inverse))
    {{graphEnd}}
  }
  ORDER BY ?entity ?inverse
`;

const INCOMING_RESTRICTIONS_QUERY = `
  SELECT DISTINCT ?entity ?source ?property ?kind ?cardinality
  WHERE {
    {{graphStart}}
      VALUES ?entity { {{iris}} }
      ?source <http://www.w3.org/2000/01/rdf-schema#subClassOf> ?restriction .
      ?restriction a <http://www.w3.org/2002/07/owl#Restriction> ;
                   <http://www.w3.org/2002/07/owl#onProperty> ?property .
      {
        ?restriction <http://www.w3.org/2002/07/owl#someValuesFrom> ?entity .
        BIND("some" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#allValuesFrom> ?entity .
        BIND("all" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#hasValue> ?entity .
        BIND("hasValue" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#minQualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onClass> ?entity .
        BIND("min" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#maxQualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onClass> ?entity .
        BIND("max" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#qualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onClass> ?entity .
        BIND("exact" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#minQualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onDataRange> ?entity .
        BIND("min" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#maxQualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onDataRange> ?entity .
        BIND("max" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#qualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onDataRange> ?entity .
        BIND("exact" AS ?kind)
      }
    {{graphEnd}}
    FILTER(isIRI(?source))
  }
  ORDER BY ?entity ?source ?property ?kind ?cardinality
`;

@Injectable()
export class DiagramService {
  constructor(
    @Inject(EntitiesService) private readonly entities: EntitiesService,
    @Inject(GraphStoreService) private readonly graphStore: GraphStoreService,
    @Inject(DIAGRAM_MAX_EDGES) private readonly maxEdges: number = DEFAULT_MAX_EDGES,
    @Inject(DIAGRAM_MAX_INDIVIDUALS_PER_CLASS)
    private readonly maxIndividualsPerClass: number = DEFAULT_MAX_INDIVIDUALS_PER_CLASS
  ) {}

  async getDiagram(
    center: string,
    radius: number,
    workspace?: string,
    lang = DEFAULT_LANGUAGE
  ): Promise<DiagramResponse> {
    const maxRadius = 2;
    const safeRadius = Math.min(Math.max(1, radius), maxRadius);

    const visited = new Set<string>();
    const queue: { iri: string; depth: number }[] = [{ iri: center, depth: 0 }];
    const collectedEdges: InternalEdge[] = [];
    const collectedEdgeKeys = new Set<string>();
    const neighborhoods = new Map<string, Neighborhood>();
    const nodeKinds = new Map<string, DiagramNodeKind>();
    let truncated = false;

    // A punned IRI (both class and individual) is drawn as a class.
    const markKind = (iri: string, kind: DiagramNodeKind) => {
      if (kind === 'class' || !nodeKinds.has(iri)) {
        nodeKinds.set(iri, kind);
      }
    };

    traversal: while (queue.length > 0) {
      const { iri, depth } = queue.shift()!;
      if (visited.has(iri)) continue;
      visited.add(iri);

      if (depth >= safeRadius) continue;

      try {
        const entity = nodeKinds.get(iri) === 'class'
          ? { type: 'class' as const, types: [] }
          : await this.entities.getEntityType(iri, workspace);
        if (entity.type !== 'class' && entity.type !== 'individual') continue;
        markKind(iri, entity.type);
        const batch = await this.readNeighborhoods([{ iri, kind: entity.type }], workspace, entity.types);
        const neighborhood = batch.get(iri)!;
        neighborhoods.set(iri, neighborhood);
        truncated ||= neighborhood.truncated;

        for (const edge of neighborhood.edges) {
          const edgeKey = this.internalEdgeKey(edge);
          if (collectedEdgeKeys.has(edgeKey)) {
            continue;
          }

          if (collectedEdges.length >= this.maxEdges) {
            truncated = true;
            break traversal;
          }
          collectedEdgeKeys.add(edgeKey);
          collectedEdges.push(edge);

          markKind(edge.source, edge.sourceKind);
          markKind(edge.targetIri, edge.targetKind);

          const neighbor = edge.source === iri ? edge.targetIri : edge.source;
          if (neighbor !== iri && !visited.has(neighbor)) {
            queue.push({ iri: neighbor, depth: depth + 1 });
          }
        }
      } catch (error) {
        if (iri === center || !(error instanceof NotFoundException)) throw error;
      }
    }

    const finalNodeIris = new Set<string>([center]);
    const propertyIris = new Set<string>();
    
    for (const edge of collectedEdges) {
      finalNodeIris.add(edge.source);
      finalNodeIris.add(edge.targetIri);
      if (!FIXED_LABELS.has(edge.property)) {
        propertyIris.add(edge.property);
      }
    }

    const [labels, transitive, inverses] = await Promise.all([
      this.fetchLabels([...finalNodeIris, ...propertyIris], workspace, lang),
      this.transitiveProperties(workspace),
      this.inverseProperties([...propertyIris], workspace, lang)
    ]);

    const baseNodes: DiagramNode[] = Array.from(finalNodeIris).map((iri) => ({
      id: diagramId(['node', iri]),
      iri,
      label: labels.get(iri) ?? this.iriFragment(iri),
      isCenter: iri === center,
      kind: nodeKinds.get(iri) ?? 'class'
    }));

    const nodes = await this.enrichNodes(baseNodes, workspace, lang, neighborhoods);
    const nodeIdByIri = new Map(nodes.map((node) => [node.iri, node.id] as const));

    const responseEdges: DiagramEdge[] = collectedEdges.map((edge) => ({
      id: diagramId(['edge', edge.source, edge.property, edge.targetIri, edge.kind, edge.cardinality ?? '', ...(edge.inheritedFrom ? [edge.inheritedFrom] : [])]),
      source: nodeIdByIri.get(edge.source) ?? diagramId(['node', edge.source]),
      target: nodeIdByIri.get(edge.targetIri) ?? diagramId(['node', edge.targetIri]),
      property: edge.property,
      ...(transitive.has(edge.property) ? { transitive: true } : {}),
      label: FIXED_LABELS.get(edge.property) ?? labels.get(edge.property) ?? this.iriFragment(edge.property),
      ...(inverses.has(edge.property) ? { inverse: inverses.get(edge.property) } : {}),
      inheritedFrom: edge.inheritedFrom,
      kind: edge.kind,
      cardinality: edge.cardinality
    }));

    return {
      center,
      radius: safeRadius,
      nodes,
      edges: responseEdges,
      truncated
    };
  }

  async transitiveProperties(workspace?: string): Promise<Set<string>> {
    const query = `
      SELECT DISTINCT ?property WHERE {
        {{graphStart}}
          ?property a <http://www.w3.org/2002/07/owl#TransitiveProperty> .
          FILTER(isIRI(?property))
        {{graphEnd}}
      }`;
    const rows = await this.graphStore.select(this.prepareQuery(query, workspace), {}, workspace, EXPLICIT_STATEMENTS);
    return new Set(rows.map(row => row.property.value));
  }

  /** The declared opposite of every property that has one. A symmetric property is its own opposite. */
  async inverseProperties(properties: string[], workspace?: string, lang = DEFAULT_LANGUAGE) {
    const inverses = new Map<string, string>();
    for (const { entity, inverse } of await this.selectFor(INVERSE_PROPERTIES_QUERY, properties, workspace)) {
      if (!inverses.has(entity.value)) inverses.set(entity.value, inverse.value);
    }
    const labels = await this.fetchLabels([...inverses.values()], workspace, lang);
    return new Map([...inverses].map(([property, inverse]) =>
      [property, { property: inverse, label: labels.get(inverse) ?? this.iriFragment(inverse) }]));
  }

  async enrichNodes(
    nodes: DiagramNode[], workspace?: string, lang = DEFAULT_LANGUAGE,
    known = new Map<string, Neighborhood>()
  ): Promise<DiagramNode[]> {
    // Boundary nodes and overview nodes need their own one-step candidates.
    // Read them together and reuse the declarations for compact fields.
    const missing = nodes.filter(n => !known.has(n.iri));
    const boundary = await this.readNeighborhoods(missing, workspace);
    const neighborhoods = new Map([...known, ...boundary]);
    const iris = new Set<string>();
    const definitionIris = new Set<string>(nodes.map(n => n.iri));
    for (const { fields } of neighborhoods.values()) {
      for (const member of fields ?? []) {
        iris.add(member.property);
        definitionIris.add(member.property);
        if (member.valueIri) iris.add(member.valueIri);
      }
    }
    const [labels, definitions] = await Promise.all([
      this.fetchLabels([...iris], workspace, lang),
      this.fetchDefinitions([...definitionIris], workspace, lang)
    ]);
    return nodes.map((node) => {
      const { fields, info, edges } = neighborhoods.get(node.iri)!;
      const direct = new Set<string>(), inherited = new Set<string>();
      for (const edge of edges) {
        const other = edge.source === node.iri ? edge.targetIri : edge.source;
        if (other === node.iri) continue;
        const id = diagramId(['node', other]);
        if (edge.inheritedFrom) inherited.add(id);
        else direct.add(id);
      }
      const neighbors = { direct: [...direct], inherited: [...inherited].filter(id => !direct.has(id)) };
      const definition = definitions.get(node.iri);
      const withDefinition = definition ? { ...node, definition } : node;
      if (!fields || !info) return { ...withDefinition, neighbors };
      const attributes = fields.map(({ valueIri, ...field }): DiagramAttribute => {
        const attrDef = definitions.get(field.property);
        return {
          ...field,
          label: labels.get(field.property) ?? this.iriFragment(field.property),
          value: valueIri ? labels.get(valueIri) ?? this.iriFragment(valueIri) : field.value,
          ...(attrDef ? { definition: attrDef } : {})
        };
      });
      return {
        ...withDefinition, neighbors, ...(attributes.length ? { attributes } : {}),
        ...(info.superclasses.length ? { superclasses: info.superclasses } : {}),
        ...(info.enumeration ? { enumeration: true } : {}),
        ...(info.classifier ? { classifier: true } : {})
      };
    });
  }

  private classMembers(metadata: ClassMetadata): ClassMember[] {
    const fields: ClassMember[] = [];
    const key = (property: string, value: string | undefined, owner: string | undefined) =>
      JSON.stringify([property, value, owner]);
    const covered = new Set<string>();
    for (const restriction of metadata.restrictions) {
      const { property, kind, inheritedFrom } = restriction;
      const term = restriction.kind === 'hasValue' ? restriction.value : restriction.target;
      // Anonymous expressions have no navigable entity of their own.
      if (term?.value.startsWith('urn:blank:')) continue;
      const declared = metadata.properties.filter((p) => p.property === property);
      // An unqualified cardinality applies to all values of the property.
      // Keep it as a member when the range is unknown or ambiguous.
      const ranges = new Set(declared.map((p) => p.range));
      const range = !term && ranges.size === 1 ? declared[0]?.range : undefined;
      const valueIri = term?.type === 'literal' ? undefined : term?.value ?? range;
      const literalProperty = term?.type === 'datatype' || declared.some((p) => p.datatype)
        || valueIri?.startsWith('http://www.w3.org/2001/XMLSchema#');
      fields.push({
        property, kind, inheritedFrom, valueIri, value: term?.type === 'literal' ? term.value : undefined,
        targetIri: literalProperty ? undefined : valueIri,
        cardinality: 'cardinality' in restriction ? restriction.cardinality : undefined
      });
      covered.add(key(property, valueIri, inheritedFrom));
    }
    for (const { property, range, datatype, inheritedFrom } of metadata.properties) {
      if (!covered.has(key(property, range, inheritedFrom))) {
        fields.push({ property, kind: 'domainRange', inheritedFrom, valueIri: range,
          targetIri: datatype || range?.startsWith('http://www.w3.org/2001/XMLSchema#') ? undefined : range });
      }
    }
    return fields;
  }

  private async selectFor(query: string, iris: string[], workspace?: string): Promise<SparqlRow[]> {
    if (!iris.length) return [];
    const params: SparqlParams = {};
    const terms = iris.map((value, index) => {
      params[`iri${index}`] = { type: 'iri', value };
      return `{{iri${index}}}`;
    });
    const text = this.prepareQuery(query.replace('{{iris}}', terms.join(' ')), workspace);
    return this.graphStore.select(text, params, workspace, EXPLICIT_STATEMENTS);
  }

  private async byEntity(query: string, iris: string[], workspace?: string) {
    const rows = await this.selectFor(query, iris, workspace);
    return groupByEntity(rows);
  }

  private async readNeighborhoods(
    nodes: Pick<DiagramNode, 'iri' | 'kind'>[], workspace?: string, knownTypes?: string[]
  ): Promise<Map<string, Neighborhood>> {
    const classes = nodes.filter(n => n.kind === 'class').map(n => n.iri);
    const individuals = nodes.filter(n => n.kind === 'individual').map(n => n.iri);
    const [metadata, restrictions, links, instances, types, assertions, inverse] = await Promise.all([
      this.entities.getClassMetadata(classes, workspace),
      this.byEntity(INCOMING_RESTRICTIONS_QUERY, classes, workspace),
      this.byEntity(CLASS_NEIGHBORS_QUERY, classes, workspace),
      this.instanceRows(classes, workspace),
      this.byEntity(INDIVIDUAL_TYPES_QUERY, knownTypes ? [] : individuals, workspace),
      this.byEntity(OUTGOING_ASSERTIONS_QUERY, individuals, workspace),
      this.byEntity(INCOMING_ASSERTIONS_QUERY, individuals, workspace)
    ]);
    const result = new Map<string, Neighborhood>();
    for (const iri of classes) {
      const info = metadata.get(iri)!;
      const fields = this.classMembers(info);
      const incoming = this.restrictionEdges(iri, restrictions.get(iri) ?? []);
      const neighbors = (links.get(iri) ?? []).map(({ source, target, property }): InternalEdge => ({
        source: source.value, targetIri: target.value, property: property?.value ?? SUBCLASS_OF,
        kind: property ? 'domainRange' : 'subClassOf', sourceKind: 'class', targetKind: 'class'
      }));
      const outgoing = fields.flatMap((member): InternalEdge[] =>
        member.targetIri ? [{
          source: iri, targetIri: member.targetIri, property: member.property,
          kind: member.kind, cardinality: member.cardinality, inheritedFrom: member.inheritedFrom,
          sourceKind: 'class', targetKind: member.kind === 'hasValue' ? 'individual' : 'class'
        }] : []);
      const values = this.instanceEdges(iri, instances.get(iri) ?? []);
      const parents = neighbors.filter(e => e.kind === 'subClassOf' && e.source === iri);
      const children = neighbors.filter(e => e.kind === 'subClassOf' && e.targetIri === iri);
      const ranges = neighbors.filter(e => e.kind === 'domainRange' &&
        !incoming.some(r => r.source === e.source && r.property === e.property));
      // Keep the hierarchy navigable even when a highly connected class hits the edge cap.
      const edges = [
        ...parents, ...children.slice(0, 1), ...outgoing.filter(e => !e.inheritedFrom),
        ...incoming, ...values.edges, ...ranges, ...children.slice(1), ...outgoing.filter(e => e.inheritedFrom)
      ];
      result.set(iri, { info, fields, ...this.limitEdges(edges, values.truncated) });
    }
    for (const iri of individuals) {
      const classes = knownTypes ?? (types.get(iri) ?? []).map(row => row.type.value);
      result.set(iri, this.limitEdges([
        ...this.typesToEdges(iri, classes),
        ...this.assertionEdges(iri, assertions.get(iri) ?? [], inverse.get(iri) ?? [])
      ]));
    }
    return result;
  }

  // The badge and the picker must apply the same duplicate and edge limits.
  private limitEdges(edges: InternalEdge[], truncated = false): Neighborhood {
    const unique = new Map<string, InternalEdge>();
    for (const edge of edges) {
      const key = this.internalEdgeKey(edge);
      if (unique.has(key)) continue;
      if (unique.size === this.maxEdges) { truncated = true; break; }
      unique.set(key, edge);
    }
    return { edges: [...unique.values()], truncated };
  }

  private restrictionEdges(targetIri: string, rows: SparqlRow[]): InternalEdge[] {
    const edges: InternalEdge[] = [];
    for (const row of rows) {
      const source = row.source?.type === 'iri' ? row.source.value : undefined;
      const property = row.property?.type === 'iri' ? row.property.value : undefined;
      const kindValue = row.kind?.type === 'literal' ? row.kind.value : undefined;

      if (!source || !property || !this.isRestrictionKind(kindValue)) {
        continue;
      }

      const rawCardinality = row.cardinality?.type === 'literal'
        ? Number.parseInt(row.cardinality.value, 10)
        : undefined;

      edges.push({
        source,
        targetIri,
        property,
        kind: kindValue,
        cardinality: rawCardinality !== undefined && !Number.isNaN(rawCardinality) ? rawCardinality : undefined,
        sourceKind: 'class',
        targetKind: kindValue === 'hasValue' ? 'individual' : 'class'
      });
    }

    return edges;
  }

  private async instanceRows(classes: string[], workspace?: string) {
    // LIMIT is per class. Bound each subquery before combining the results.
    const rows: SparqlRow[] = [];
    const query = this.prepareQuery(CLASS_INSTANCES_QUERY, workspace);
    for (let i = 0; i < classes.length; i += 20) {
      const params: SparqlParams = { limit: this.maxIndividualsPerClass + 1 };
      const queries = classes.slice(i, i + 20).map((value, index) => {
        params[`class${index}`] = { type: 'iri', value };
        return `{ ${query.replaceAll('{{entity}}', `{{class${index}}}`)} }`;
      });
      const text = `SELECT * WHERE { ${queries.join(' UNION ')} } ORDER BY ?entity ?ind`;
      rows.push(...await this.graphStore.select(text, params, workspace, EXPLICIT_STATEMENTS));
    }
    return groupByEntity(rows);
  }

  private instanceEdges(classIri: string, rows: SparqlRow[]): Neighborhood {
    const individuals = rows
      .map((row) => (row.ind?.type === 'iri' ? row.ind.value : undefined))
      .filter((iri): iri is string => !!iri && !iri.startsWith('urn:blank:'));

    return {
      truncated: individuals.length > this.maxIndividualsPerClass,
      edges: individuals.slice(0, this.maxIndividualsPerClass).map((individual) => ({
        source: individual,
        targetIri: classIri,
        property: RDF_TYPE,
        kind: 'instanceOf',
        sourceKind: 'individual',
        targetKind: 'class'
      }))
    };
  }

  private typesToEdges(individual: string, types: string[]): InternalEdge[] {
    return types
      .filter((type) => !NON_CLASS_TYPES.has(type))
      .map((type) => ({
        source: individual,
        targetIri: type,
        property: RDF_TYPE,
        kind: 'instanceOf',
        sourceKind: 'individual',
        targetKind: 'class'
      }));
  }

  private assertionEdges(individual: string, outgoing: SparqlRow[], incoming: SparqlRow[]): InternalEdge[] {
    const edges: InternalEdge[] = [];
    for (const row of outgoing) {
      const property = row.property?.type === 'iri' ? row.property.value : undefined;
      const target = row.target?.type === 'iri' ? row.target.value : undefined;
      if (property && target && target !== individual) {
        edges.push({
          source: individual,
          targetIri: target,
          property,
          kind: 'assertion',
          sourceKind: 'individual',
          targetKind: 'individual'
        });
      }
    }
    for (const row of incoming) {
      const property = row.property?.type === 'iri' ? row.property.value : undefined;
      const source = row.source?.type === 'iri' ? row.source.value : undefined;
      if (property && source && source !== individual) {
        edges.push({
          source,
          targetIri: individual,
          property,
          kind: 'assertion',
          sourceKind: 'individual',
          targetKind: 'individual'
        });
      }
    }
    return edges;
  }

  private isRestrictionKind(kindValue?: string): kindValue is Restriction['kind'] {
    return (
      kindValue === 'some'
      || kindValue === 'all'
      || kindValue === 'hasValue'
      || kindValue === 'min'
      || kindValue === 'max'
      || kindValue === 'exact'
    );
  }

  private internalEdgeKey(edge: InternalEdge): string {
    return JSON.stringify([edge.source, edge.property, edge.targetIri, edge.kind, edge.cardinality, edge.inheritedFrom]);
  }

  private prepareQuery(query: string, workspace?: string): string {
    if (workspace) {
      return query
        .replace('{{graphStart}}', 'GRAPH {{workspace}} {')
        .replace('{{graphEnd}}', '}');
    }
    return query
      .replace('{{graphStart}}', '')
      .replace('{{graphEnd}}', '');
  }

  private async fetchLabels(iris: string[], workspace: string | undefined, lang: string): Promise<Map<string, string>> {
    const labels = new Map<string, string>();
    const rows = await this.selectFor(LABEL_QUERY, [...new Set(iris)], workspace);
    const grouped = new Map<string, Array<{ value: string; language?: string }>>();
    for (const { entity, label } of rows) {
      if (label?.type !== 'literal') continue;
      const group = grouped.get(entity.value) ?? [];
      group.push(label);
      grouped.set(entity.value, group);
    }
    for (const [iri, literals] of grouped) {
      const best = pickByLanguage(literals, lang);
      if (best) labels.set(iri, best.value);
    }
    return labels;
  }

  private async fetchDefinitions(iris: string[], workspace: string | undefined, lang: string): Promise<Map<string, string>> {
    const definitions = new Map<string, string>();
    const rows = await this.selectFor(DEFINITION_QUERY, [...new Set(iris)], workspace);
    const grouped = new Map<string, Array<{ predicate: string; value: string; language?: string }>>();
    for (const { entity, predicate, definition } of rows) {
      if (definition?.type !== 'literal' || !definition.value.trim()) continue;
      const group = grouped.get(entity.value) ?? [];
      group.push({ predicate: predicate?.value ?? '', value: definition.value.trim(), language: definition.language });
      grouped.set(entity.value, group);
    }
    const compare = compareByLanguage(lang);
    for (const [iri, candidates] of grouped) {
      candidates.sort((a, b) =>
        languageRank(a.language, lang) - languageRank(b.language, lang)
        || Number(a.predicate !== SKOS_DEFINITION) - Number(b.predicate !== SKOS_DEFINITION)
        || compare(a, b)
      );
      if (candidates[0]) definitions.set(iri, candidates[0].value);
    }
    return definitions;
  }

  private iriFragment(iri: string): string {
    const parts = iri.split(/[#\/]/);
    return parts[parts.length - 1] || iri;
  }

}

function groupByEntity(rows: SparqlRow[]) {
  const groups = new Map<string, SparqlRow[]>();
  for (const row of rows) {
    const group = groups.get(row.entity.value) ?? [];
    group.push(row);
    groups.set(row.entity.value, group);
  }
  return groups;
}

type Neighborhood = { edges: InternalEdge[]; truncated: boolean; info?: ClassMetadata; fields?: ClassMember[] };

type ClassMember = Omit<DiagramAttribute, 'label'> & { valueIri?: string };

type InternalEdge = {
  source: string;
  targetIri: string;
  property: string;
  kind: DiagramEdgeKind;
  cardinality?: number;
  inheritedFrom?: string;
  sourceKind: DiagramNodeKind;
  targetKind: DiagramNodeKind;
};
