import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { diagramId } from './diagram-id.js';

import {
  DEFAULT_LANGUAGE,
  DiagramAttribute,
  DiagramEdge,
  DiagramEdgeKind,
  DiagramNode,
  DiagramNodeKind,
  DiagramResponse,
  pickByLanguage
} from '@acme/shared';

import { type ClassMetadata, EntitiesService, type Restriction } from '../entities/entities.service.js';
import { GraphStoreService } from '../sparql/graphStore.service.js';
import { EXPLICIT_STATEMENTS } from '../sparql/graphStore.js';
import { individualFilter, individualMembership, NON_CLASS_TYPES } from '../sparql/individuals.js';

export const DIAGRAM_MAX_EDGES = 'DIAGRAM_MAX_EDGES';
const DEFAULT_MAX_EDGES = 50;
export const DIAGRAM_MAX_INDIVIDUALS_PER_CLASS = 'DIAGRAM_MAX_INDIVIDUALS_PER_CLASS';
const DEFAULT_MAX_INDIVIDUALS_PER_CLASS = 10;

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const SUBCLASS_OF = 'http://www.w3.org/2000/01/rdf-schema#subClassOf';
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
  SELECT DISTINCT ?ind
  WHERE {
    {{graphStart}}
      ${individualMembership('?ind', '{{entity}}')}
      ${individualFilter('ind')}
    {{graphEnd}}
  }
  ORDER BY ?ind
  LIMIT {{limit}}
`;

const OUTGOING_ASSERTIONS_QUERY = `
  SELECT DISTINCT ?property ?target
  WHERE {
    {{graphStart}}
      {{entity}} ?property ?target .
      ${ASSERTION_PREDICATE_FILTER}
      ${individualFilter('target')}
    {{graphEnd}}
  }
`;

const INCOMING_ASSERTIONS_QUERY = `
  SELECT DISTINCT ?source ?property
  WHERE {
    {{graphStart}}
      ?source ?property {{entity}} .
      ${ASSERTION_PREDICATE_FILTER}
      ${individualFilter('source')}
    {{graphEnd}}
  }
`;

const CLASS_NEIGHBORS_QUERY = `
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  SELECT DISTINCT ?source ?target ?property WHERE {
    {{graphStart}}
      {
        {{entity}} rdfs:subClassOf ?target .
        BIND({{entity}} AS ?source)
      } UNION {
        ?source rdfs:subClassOf {{entity}} .
        BIND({{entity}} AS ?target)
      } UNION {
        ?property rdfs:range {{entity}} ; rdfs:domain ?source .
        BIND({{entity}} AS ?target)
      }
      FILTER(isIRI(?source) && isIRI(?target))
      FILTER(BOUND(?property) || ?source != ?target)
    {{graphEnd}}
  }
  ORDER BY ?source ?target ?property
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

const INCOMING_RESTRICTIONS_QUERY = `
  SELECT DISTINCT ?source ?property ?kind ?cardinality
  WHERE {
    {{graphStart}}
      ?source <http://www.w3.org/2000/01/rdf-schema#subClassOf> ?restriction .
      ?restriction a <http://www.w3.org/2002/07/owl#Restriction> ;
                   <http://www.w3.org/2002/07/owl#onProperty> ?property .
      {
        ?restriction <http://www.w3.org/2002/07/owl#someValuesFrom> {{entity}} .
        BIND("some" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#allValuesFrom> {{entity}} .
        BIND("all" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#hasValue> {{entity}} .
        BIND("hasValue" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#minQualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onClass> {{entity}} .
        BIND("min" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#maxQualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onClass> {{entity}} .
        BIND("max" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#qualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onClass> {{entity}} .
        BIND("exact" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#minQualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onDataRange> {{entity}} .
        BIND("min" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#maxQualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onDataRange> {{entity}} .
        BIND("max" AS ?kind)
      }
      UNION
      {
        ?restriction <http://www.w3.org/2002/07/owl#qualifiedCardinality> ?cardinality ;
                     <http://www.w3.org/2002/07/owl#onDataRange> {{entity}} .
        BIND("exact" AS ?kind)
      }
    {{graphEnd}}
    FILTER(isIRI(?source))
  }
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
    const metadata = new Map<string, ClassMetadata>();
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
        let edges: InternalEdge[];

        if (entity.type === 'class') {
          markKind(iri, 'class');
          const [classMetadata, incoming, neighbors, instances] = await Promise.all([
            this.entities.getClassMetadata([iri], workspace),
            this.fetchIncomingRestrictionEdges(iri, workspace),
            this.fetchClassNeighbors(iri, workspace),
            this.fetchInstanceEdges(iri, workspace)
          ]);
          const classInfo = classMetadata.get(iri)!;
          metadata.set(iri, classInfo);
          const outgoing = this.classMembers(classInfo).flatMap((member): InternalEdge[] =>
            member.targetIri ? [{
              source: iri, targetIri: member.targetIri, property: member.property,
              kind: member.kind, cardinality: member.cardinality, inheritedFrom: member.inheritedFrom,
              sourceKind: 'class', targetKind: member.kind === 'hasValue' ? 'individual' : 'class'
            }] : []);
          const uniqueNeighbors = neighbors.filter((edge) => edge.kind === 'subClassOf' ||
            !incoming.some((r) => r.source === edge.source && r.property === edge.property));
          truncated ||= instances.truncated;
          const parents = uniqueNeighbors.filter((e) => e.kind === 'subClassOf' && e.source === iri);
          const children = uniqueNeighbors.filter((e) => e.kind === 'subClassOf' && e.targetIri === iri);
          // Keep the hierarchy navigable even when a highly connected class hits the edge cap.
          edges = [
            ...parents, ...children.slice(0, 1),
            ...outgoing.filter((e) => !e.inheritedFrom),
            ...incoming, ...instances.edges, ...uniqueNeighbors.filter((e) => e.kind === 'domainRange'),
            ...children.slice(1), ...outgoing.filter((e) => e.inheritedFrom)
          ];
        } else if (entity.type === 'individual') {
          markKind(iri, 'individual');
          edges = [
            ...this.typesToEdges(iri, entity.types),
            ...(await this.fetchAssertionEdges(iri, workspace))
          ];
        } else {
          continue;
        }

        for (const edge of edges) {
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

    const labels = await this.fetchLabels([...finalNodeIris, ...propertyIris], workspace, lang);

    const baseNodes: DiagramNode[] = Array.from(finalNodeIris).map((iri) => ({
      id: diagramId(['node', iri]),
      iri,
      label: labels.get(iri) ?? this.iriFragment(iri),
      isCenter: iri === center,
      kind: nodeKinds.get(iri) ?? 'class'
    }));

    const nodes = await this.enrichNodes(baseNodes, workspace, lang, metadata);
    const nodeIdByIri = new Map(nodes.map((node) => [node.iri, node.id] as const));

    const responseEdges: DiagramEdge[] = collectedEdges.map((edge) => ({
      id: diagramId(['edge', edge.source, edge.property, edge.targetIri, edge.kind, edge.cardinality ?? '', ...(edge.inheritedFrom ? [edge.inheritedFrom] : [])]),
      source: nodeIdByIri.get(edge.source) ?? diagramId(['node', edge.source]),
      target: nodeIdByIri.get(edge.targetIri) ?? diagramId(['node', edge.targetIri]),
      property: edge.property,
      label: FIXED_LABELS.get(edge.property) ?? labels.get(edge.property) ?? this.iriFragment(edge.property),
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

  async enrichNodes(
    nodes: DiagramNode[], workspace?: string, lang = DEFAULT_LANGUAGE,
    known = new Map<string, ClassMetadata>()
  ): Promise<DiagramNode[]> {
    const missing = nodes.filter((n) => n.kind === 'class' && !known.has(n.iri));
    const boundary = await this.entities.getClassMetadata(missing.map((n) => n.iri), workspace);
    const metadata = new Map([...known, ...boundary]);
    const members = new Map([...metadata].map(([iri, info]) => [iri, this.classMembers(info)]));
    const iris = new Set<string>();
    for (const list of members.values()) {
      for (const member of list) {
        iris.add(member.property);
        if (member.valueIri) iris.add(member.valueIri);
      }
    }
    const labels = await this.fetchLabels([...iris], workspace, lang);
    return nodes.map((node) => {
      const fields = members.get(node.iri);
      if (!fields) return node;
      const attributes = fields.map(({ valueIri, ...field }): DiagramAttribute => ({
        ...field, label: labels.get(field.property) ?? this.iriFragment(field.property),
        value: valueIri ? labels.get(valueIri) ?? this.iriFragment(valueIri) : field.value
      }));
      return {
        ...node, ...(attributes.length ? { attributes } : {}),
        ...(metadata.get(node.iri)?.enumeration ? { enumeration: true } : {}),
        ...(metadata.get(node.iri)?.classifier ? { classifier: true } : {})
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

  private async fetchClassNeighbors(iri: string, workspace?: string): Promise<InternalEdge[]> {
    const rows = await this.graphStore.select(this.prepareQuery(CLASS_NEIGHBORS_QUERY, workspace),
      { entity: { type: 'iri', value: iri } }, workspace, EXPLICIT_STATEMENTS);
    return rows.map(({ source, target, property }) => ({
      source: source.value, targetIri: target.value, property: property?.value ?? SUBCLASS_OF,
      kind: property ? 'domainRange' : 'subClassOf', sourceKind: 'class', targetKind: 'class'
    }));
  }

  private async fetchIncomingRestrictionEdges(targetIri: string, workspace?: string): Promise<InternalEdge[]> {
    const rows = await this.graphStore.select(
      this.prepareQuery(INCOMING_RESTRICTIONS_QUERY, workspace),
      { entity: { type: 'iri', value: targetIri } },
      workspace, EXPLICIT_STATEMENTS
    );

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

  private async fetchInstanceEdges(
    classIri: string,
    workspace?: string
  ): Promise<{ edges: InternalEdge[]; truncated: boolean }> {
    const rows = await this.graphStore.select(
      this.prepareQuery(CLASS_INSTANCES_QUERY, workspace),
      { entity: { type: 'iri', value: classIri }, limit: this.maxIndividualsPerClass + 1 },
      workspace, EXPLICIT_STATEMENTS
    );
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

  private async fetchAssertionEdges(individual: string, workspace?: string): Promise<InternalEdge[]> {
    const params = { entity: { type: 'iri', value: individual } } as const;
    const [outgoing, incoming] = await Promise.all([
      this.graphStore.select(this.prepareQuery(OUTGOING_ASSERTIONS_QUERY, workspace), params, workspace, EXPLICIT_STATEMENTS),
      this.graphStore.select(this.prepareQuery(INCOMING_ASSERTIONS_QUERY, workspace), params, workspace, EXPLICIT_STATEMENTS)
    ]);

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
    if (!iris.length) return labels;
    const params: Record<string, { type: 'iri'; value: string }> = {};
    const terms = [...new Set(iris)].map((iri, index) => {
      params[`iri${index}`] = { type: 'iri', value: iri };
      return `{{iri${index}}}`;
    });
    const query = LABEL_QUERY.replace('{{iris}}', terms.join(' '));
    const rows = await this.graphStore.select(this.prepareQuery(query, workspace), params, workspace, EXPLICIT_STATEMENTS);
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

  private iriFragment(iri: string): string {
    const parts = iri.split(/[#\/]/);
    return parts[parts.length - 1] || iri;
  }

}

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
