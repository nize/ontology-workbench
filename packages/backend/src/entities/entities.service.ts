import { type AnnotationPropertyOption, type ClassProperty, type EntityAnnotation, EntityType } from '@acme/shared';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';

import { GraphStoreService } from '../sparql/graphStore.service.js';
import { compareByLanguage, DEFAULT_LANGUAGE, pickByLanguage } from '@acme/shared';
import { individualMembership } from '../sparql/individuals.js';
import { EXPLICIT_STATEMENTS, type SparqlBinding, type SparqlParams, type SparqlRow } from '../sparql/graphStore.js';

export interface LiteralValue {
  value: string;
  language?: string;
  datatype?: string;
}

export interface RestrictionTarget {
  type: 'iri' | 'datatype';
  value: string;
}

export interface RestrictionValue {
  type: 'iri' | 'literal';
  value: string;
  language?: string;
  datatype?: string;
}

export type Restriction =
  | {
      kind: 'some' | 'all';
      property: string;
      target: RestrictionValue;
    }
  | {
      kind: 'hasValue';
      property: string;
      value: RestrictionValue;
    }
  | {
      kind: 'min' | 'max' | 'exact';
      property: string;
      cardinality: number;
      qualified?: boolean;
      target?: RestrictionTarget;
    };

export interface ClassMetadata {
  superclasses: string[];
  restrictions: (Restriction & { inheritedFrom?: string })[];
  properties: ClassProperty[];
  enumeration: boolean;
  classifier: boolean;
}

export interface EntityDetails {
  iri: string;
  type: EntityType;
  labels: LiteralValue[];
  aliases: LiteralValue[];
  annotations: EntityAnnotation[];
  comment: LiteralValue;
  superclasses: string[];
  ancestors: { iri: string; distance: number; label?: string; otherLabels?: string[] }[];
  restrictions: Restriction[];
  inheritedRestrictions: (Restriction & { inheritedFrom: string })[];
  properties: ClassProperty[];
  domain: string[];
  range: string[];
  subPropertyOf: string[];
  types: string[];
}

const TYPE_QUERY = `
  SELECT DISTINCT ?type
  WHERE {
    {{graphStart}}
      ${individualMembership('{{entity}}', '?type')}
      FILTER(isIRI(?type))
    {{graphEnd}}
  }
`;

const ANNOTATIONS_QUERY = `
  PREFIX owl: <http://www.w3.org/2002/07/owl#>
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
  SELECT DISTINCT ?owner ?predicate ?value ?propertyLabel
  WHERE {
    {{graphStart}}
      {{annotationOwners}}
      ?owner ?predicate ?value .
      FILTER (
        EXISTS { ?predicate a owl:AnnotationProperty } ||
        ?predicate IN (
          rdfs:label, rdfs:comment, rdfs:seeAlso, rdfs:isDefinedBy,
          owl:versionInfo, owl:priorVersion, owl:backwardCompatibleWith,
          owl:incompatibleWith, owl:deprecated,
          skos:prefLabel, skos:altLabel, skos:hiddenLabel, skos:definition,
          skos:note, skos:scopeNote, skos:example, skos:editorialNote,
          skos:changeNote, skos:historyNote,
          <http://purl.org/dc/elements/1.1/source>, <http://purl.org/dc/terms/source>
        )
      )
      OPTIONAL {
        ?predicate (rdfs:label|skos:prefLabel) ?propertyLabel .
        FILTER(isLiteral(?propertyLabel))
      }
    {{graphEnd}}
  }
  ORDER BY ?predicate LANG(?value) ?value
`;

const ANNOTATION_PROPERTIES_QUERY = `
  PREFIX owl: <http://www.w3.org/2002/07/owl#>
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
  SELECT DISTINCT ?predicate ?propertyLabel
  WHERE {
    {{graphStart}}
      {
        ?predicate a owl:AnnotationProperty .
      }
      UNION
      {
        VALUES ?predicate {
          rdfs:label rdfs:comment rdfs:seeAlso rdfs:isDefinedBy
          owl:versionInfo owl:priorVersion owl:backwardCompatibleWith
          owl:incompatibleWith owl:deprecated
          skos:prefLabel skos:altLabel skos:hiddenLabel skos:definition
          skos:note skos:scopeNote skos:example skos:editorialNote
          skos:changeNote skos:historyNote
          <http://purl.org/dc/elements/1.1/source> <http://purl.org/dc/terms/source>
        }
        FILTER EXISTS { ?s ?predicate ?o }
      }
      FILTER(isIRI(?predicate))
      OPTIONAL {
        ?predicate (rdfs:label|skos:prefLabel) ?propertyLabel .
        FILTER(isLiteral(?propertyLabel))
      }
    {{graphEnd}}
  }
  ORDER BY ?predicate
`;

const CLASS_SUPERCLASS_QUERY = `
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  SELECT DISTINCT ?child ?superclass
  WHERE {
    {{graphStart}}
      {{entity}} rdfs:subClassOf* ?child .
      ?child rdfs:subClassOf ?superclass .
      FILTER(isIRI(?superclass))
    {{graphEnd}}
  }
`;

const CLASS_ANCESTORS_QUERY = `
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  SELECT DISTINCT ?class ?owner ?direct WHERE {
    {{graphStart}}
      VALUES ?class { {{iris}} }
      ?class rdfs:subClassOf* ?owner .
      FILTER(isIRI(?owner))
      BIND(EXISTS { ?class rdfs:subClassOf ?owner } AS ?direct)
    {{graphEnd}}
  }
  ORDER BY ?class ?owner
`;

const CLASS_RESTRICTIONS_QUERY = `
  PREFIX owl: <http://www.w3.org/2002/07/owl#>
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  SELECT ?owner ?restriction ?predicate ?object WHERE {
    {{graphStart}}
      VALUES ?owner { {{iris}} }
      ?owner rdfs:subClassOf ?restriction .
      ?restriction a owl:Restriction ; ?predicate ?object .
      FILTER(?predicate != <http://www.w3.org/1999/02/22-rdf-syntax-ns#type>)
    {{graphEnd}}
  }
`;

const CLASS_PROPERTIES_QUERY = `
  PREFIX owl: <http://www.w3.org/2002/07/owl#>
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
  SELECT DISTINCT ?owner ?property ?range ?datatype WHERE {
    {{graphStart}}
      VALUES ?owner { {{iris}} }
      ?property rdfs:domain ?owner .
      FILTER(isIRI(?property))
      OPTIONAL { ?property rdfs:range ?range . FILTER(isIRI(?range)) }
      BIND(EXISTS { ?property a owl:DatatypeProperty } || (BOUND(?range) && EXISTS { ?range a rdfs:Datatype }) AS ?datatype)
    {{graphEnd}}
  }
  ORDER BY ?owner ?property ?range
`;

const ENUMERATIONS_QUERY = `
  PREFIX owl: <http://www.w3.org/2002/07/owl#>
  SELECT DISTINCT ?owner WHERE {
    {{graphStart}}
      VALUES ?owner { {{iris}} }
      ?owner (owl:equivalentClass|^owl:equivalentClass)? / owl:oneOf ?list .
    {{graphEnd}}
  }
`;

const PROPERTY_DOMAIN_QUERY = `
  SELECT DISTINCT ?domain
  WHERE {
    {{graphStart}}
      {{entity}} <http://www.w3.org/2000/01/rdf-schema#domain> ?domain .
      FILTER(isIRI(?domain))
    {{graphEnd}}
  }
`;

const PROPERTY_RANGE_QUERY = `
  SELECT DISTINCT ?range
  WHERE {
    {{graphStart}}
      {{entity}} <http://www.w3.org/2000/01/rdf-schema#range> ?range .
      FILTER(isIRI(?range))
    {{graphEnd}}
  }
`;

const PROPERTY_SUPERPROPERTY_QUERY = `
  SELECT DISTINCT ?super
  WHERE {
    {{graphStart}}
      {{entity}} <http://www.w3.org/2000/01/rdf-schema#subPropertyOf> ?super .
      FILTER(isIRI(?super))
    {{graphEnd}}
  }
`;

const CLASS_TYPE_IRIS = new Set([
  'http://www.w3.org/2002/07/owl#Class',
  'http://www.w3.org/2000/01/rdf-schema#Class'
]);

const PROPERTY_TYPE_IRIS = new Set([
  'http://www.w3.org/1999/02/22-rdf-syntax-ns#Property',
  'http://www.w3.org/2002/07/owl#ObjectProperty',
  'http://www.w3.org/2002/07/owl#DatatypeProperty',
  'http://www.w3.org/2002/07/owl#AnnotationProperty',
  'http://www.w3.org/2002/07/owl#FunctionalProperty'
]);

const OWL_ON_PROPERTY_IRI = 'http://www.w3.org/2002/07/owl#onProperty';
const OWL_SOME_VALUES_FROM_IRI = 'http://www.w3.org/2002/07/owl#someValuesFrom';
const OWL_ALL_VALUES_FROM_IRI = 'http://www.w3.org/2002/07/owl#allValuesFrom';
const OWL_HAS_VALUE_IRI = 'http://www.w3.org/2002/07/owl#hasValue';
const OWL_MIN_QUALIFIED_CARDINALITY_IRI = 'http://www.w3.org/2002/07/owl#minQualifiedCardinality';
const OWL_MIN_CARDINALITY_IRI = 'http://www.w3.org/2002/07/owl#minCardinality';
const OWL_MAX_QUALIFIED_CARDINALITY_IRI = 'http://www.w3.org/2002/07/owl#maxQualifiedCardinality';
const OWL_MAX_CARDINALITY_IRI = 'http://www.w3.org/2002/07/owl#maxCardinality';
const OWL_QUALIFIED_CARDINALITY_IRI = 'http://www.w3.org/2002/07/owl#qualifiedCardinality';
const OWL_CARDINALITY_IRI = 'http://www.w3.org/2002/07/owl#cardinality';
const OWL_ON_CLASS_IRI = 'http://www.w3.org/2002/07/owl#onClass';
const OWL_ON_DATA_RANGE_IRI = 'http://www.w3.org/2002/07/owl#onDataRange';

function literalKey(literal: LiteralValue): string {
  return `${literal.value}|${literal.language ?? ''}|${literal.datatype ?? ''}`;
}

function sortLiterals(values: LiteralValue[]): LiteralValue[] {
  return [...values].sort((a, b) => {
    if (a.value !== b.value) {
      return a.value.localeCompare(b.value);
    }
    const langA = a.language ?? '';
    const langB = b.language ?? '';
    if (langA !== langB) {
      return langA.localeCompare(langB);
    }
    const dtA = a.datatype ?? '';
    const dtB = b.datatype ?? '';
    return dtA.localeCompare(dtB);
  });
}

function toLiteral(binding: SparqlBinding): LiteralValue {
  if (binding.type === 'iri') {
    throw new Error('Expected literal binding');
  }
  return {
    value: binding.value,
    language: binding.language,
    datatype: binding.datatype
  };
}

function toRestrictionValue(binding: SparqlBinding): RestrictionValue {
  if (binding.type === 'iri') {
    return { type: 'iri', value: binding.value };
  }
  return {
    type: 'literal',
    value: binding.value,
    language: binding.language,
    datatype: binding.datatype
  };
}

function toRestrictionTarget(binding: SparqlBinding): RestrictionTarget | undefined {
  if (binding.type !== 'iri') {
    return undefined;
  }
  return { type: 'iri', value: binding.value };
}

function parseCardinality(binding?: SparqlBinding): number | undefined {
  if (!binding || binding.type !== 'literal') {
    return undefined;
  }
  const parsed = Number.parseInt(binding.value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

@Injectable()
export class EntitiesService {
  constructor(@Inject(GraphStoreService) private readonly graphStore: GraphStoreService) {}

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

  async getEntityType(iri: string, workspace?: string): Promise<{ type: EntityType; types: string[] }> {
    const params: SparqlParams = { entity: { type: 'iri', value: iri } };
    const typeRows = await this.graphStore.select(
      this.prepareQuery(TYPE_QUERY, workspace),
      params,
      workspace, EXPLICIT_STATEMENTS
    );
    let entityType: EntityType;
    let typeIris = new Set<string>();

    if (typeRows.length === 0) {
      if (iri === 'http://www.w3.org/2002/07/owl#Thing') {
        entityType = 'class';
        typeIris.add('http://www.w3.org/2002/07/owl#Class');
      } else {
        // Check if it exists
        const checkQuery = `
          SELECT ?x
          WHERE {
            {{graphStart}}
              { {{entity}} ?p ?o . BIND(1 as ?x) }
              UNION
              { ?s ?p {{entity}} . BIND(1 as ?x) }
            {{graphEnd}}
          }
          LIMIT 1
        `;
        const checkRows = await this.graphStore.select(this.prepareQuery(checkQuery, workspace), params, workspace, EXPLICIT_STATEMENTS);
        if (checkRows.length === 0) {
          throw new NotFoundException(`Entity not found: ${iri}`);
        }

        // A named class need not carry an explicit rdf:type declaration.
        const subClassCheckQuery = `
          PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
          PREFIX owl: <http://www.w3.org/2002/07/owl#>
          SELECT ?s WHERE {
            {{graphStart}}
              { {{entity}} (rdfs:subClassOf|^rdfs:subClassOf|owl:oneOf|owl:equivalentClass|^owl:equivalentClass) ?s }
              UNION { ?s a {{entity}} }
              UNION { ?s rdfs:domain {{entity}} }
              UNION { ?s a owl:ObjectProperty ; rdfs:range {{entity}} }
              UNION { ?s owl:onClass {{entity}} }
            {{graphEnd}}
          }
          LIMIT 1
        `;
        const subClassRows = await this.graphStore.select(this.prepareQuery(subClassCheckQuery, workspace), params, workspace, EXPLICIT_STATEMENTS);
        
        if (subClassRows.length > 0) {
          entityType = 'class';
        } else {
          entityType = 'individual';
        }
      }
    } else {
      typeIris = new Set(typeRows.map((row) => row.type?.value).filter(Boolean) as string[]);
      entityType = this.resolveEntityType(typeIris);
    }

    return { type: entityType, types: Array.from(typeIris).sort() };
  }

  async listAnnotationProperties(workspace?: string, lang = DEFAULT_LANGUAGE): Promise<AnnotationPropertyOption[]> {
    const rows = await this.graphStore.select(
      this.prepareQuery(ANNOTATION_PROPERTIES_QUERY, workspace),
      {},
      workspace,
      EXPLICIT_STATEMENTS
    );
    const byPredicate = new Map<string, LiteralValue[]>();
    for (const row of rows) {
      const iri = row.predicate?.value;
      if (!iri) continue;
      const list = byPredicate.get(iri) ?? [];
      if (row.propertyLabel?.type === 'literal' && row.propertyLabel.value.trim()) {
        list.push(toLiteral(row.propertyLabel));
      }
      byPredicate.set(iri, list);
    }
    const displayName = (iri: string, label?: string) => label || iri.split(/[#/]/).pop() || iri;
    return [...byPredicate.entries()]
      .map(([iri, labels]): AnnotationPropertyOption => {
        const label = pickByLanguage(labels, lang)?.value;
        return label ? { iri, label } : { iri };
      })
      .sort((a, b) => displayName(a.iri, a.label).localeCompare(displayName(b.iri, b.label), undefined, { sensitivity: 'base' })
        || a.iri.localeCompare(b.iri));
  }

  async getEntityDetails(iri: string, workspace?: string, lang = DEFAULT_LANGUAGE): Promise<EntityDetails> {
    const params: SparqlParams = { entity: { type: 'iri', value: iri } };
    const { type: entityType, types } = await this.getEntityType(iri, workspace);
    const annotationOwners = entityType === 'class'
      ? '{{entity}} rdfs:subClassOf* ?owner . FILTER(isIRI(?owner))'
      : 'BIND({{entity}} AS ?owner)';
    const [annotations, superclasses, metadata, domain, range, superproperties] =
      await Promise.all([
        this.graphStore.select(this.prepareQuery(ANNOTATIONS_QUERY.replace('{{annotationOwners}}', annotationOwners), workspace), params, workspace, EXPLICIT_STATEMENTS),
        entityType === 'class'
          ? this.graphStore.select(this.prepareQuery(CLASS_SUPERCLASS_QUERY, workspace), params, workspace, EXPLICIT_STATEMENTS)
          : Promise.resolve([]),
        entityType === 'class'
          ? this.getClassMetadata([iri], workspace)
          : Promise.resolve(new Map<string, ClassMetadata>()),
        entityType === 'property'
          ? this.graphStore.select(this.prepareQuery(PROPERTY_DOMAIN_QUERY, workspace), params, workspace, EXPLICIT_STATEMENTS)
          : Promise.resolve([]),
        entityType === 'property'
          ? this.graphStore.select(this.prepareQuery(PROPERTY_RANGE_QUERY, workspace), params, workspace, EXPLICIT_STATEMENTS)
          : Promise.resolve([]),
        entityType === 'property'
          ? this.graphStore.select(this.prepareQuery(PROPERTY_SUPERPROPERTY_QUERY, workspace), params, workspace, EXPLICIT_STATEMENTS)
          : Promise.resolve([])
      ]);

    const { labels, aliases, comment, groups } = this.normalizeAnnotations(annotations, lang, iri);
    const parents = new Map<string, string[]>();
    for (const { child, superclass } of superclasses) {
      const list = parents.get(child.value) ?? [];
      list.push(superclass.value);
      parents.set(child.value, list);
    }
    const superIris = (parents.get(iri) ?? []).filter(parent => parent !== iri).sort();
    const distances = new Map([[iri, 0]]);
    const queue = [iri];
    for (let i = 0; i < queue.length; i++) {
      const child = queue[i];
      for (const parent of parents.get(child) ?? []) {
        if (distances.has(parent)) continue;
        distances.set(parent, distances.get(child)! + 1);
        queue.push(parent);
      }
    }
    const ancestorLabels = new Map<string, LiteralValue[]>();
    for (const { owner, predicate, value } of annotations) {
      if (value?.type !== 'literal' || !owner || !['http://www.w3.org/2000/01/rdf-schema#label',
        'http://www.w3.org/2004/02/skos/core#prefLabel'].includes(predicate?.value)) continue;
      const list = ancestorLabels.get(owner.value) ?? [];
      list.push(toLiteral(value));
      ancestorLabels.set(owner.value, list);
    }
    const ancestors = queue.slice(1).map(iri => {
      const names = ancestorLabels.get(iri) ?? [];
      const label = pickByLanguage(names, lang)?.value;
      // The panel displays definitions in every language, regardless of the preferred UI label.
      const otherLabels = [...new Set(names.map(name => name.value))].filter(name => name !== label);
      return { iri, distance: distances.get(iri)!, label, ...(otherLabels.length && { otherLabels }) };
    });
    const classMetadata = metadata.get(iri);
    const restrictionList = classMetadata?.restrictions ?? [];
    const domainIris = this.normalizeIriSet(domain, 'domain');
    const rangeIris = this.normalizeIriSet(range, 'range');
    const superPropertyIris = this.normalizeIriSet(superproperties, 'super');

    return {
      iri,
      type: entityType,
      labels,
      aliases,
      comment,
      annotations: groups,
      superclasses: superIris,
      ancestors,
      restrictions: restrictionList.filter((item) => !item.inheritedFrom),
      inheritedRestrictions: restrictionList.filter((item): item is Restriction & { inheritedFrom: string } => !!item.inheritedFrom),
      properties: classMetadata?.properties ?? [],
      domain: domainIris,
      range: rangeIris,
      subPropertyOf: superPropertyIris,
      types
    };
  }

  async getClassMetadata(iris: string[], workspace?: string): Promise<Map<string, ClassMetadata>> {
    const result = new Map<string, ClassMetadata>();
    if (!iris.length) return result;
    const selectIris = (query: string, values: string[]) => {
      const params: SparqlParams = {};
      const terms = values.map((value, index) => {
        params[`iri${index}`] = { type: 'iri', value };
        return `{{iri${index}}}`;
      });
      return this.graphStore.select(this.prepareQuery(query.replace('{{iris}}', terms.join(' ')), workspace), params, workspace, EXPLICIT_STATEMENTS);
    };

    // Resolve the small set of declaring classes first. Joining the unrestricted
    // declaration query to a transitive path can scan the entire ontology.
    const ancestry = await selectIris(CLASS_ANCESTORS_QUERY, iris);
    const owners = new Map(iris.map((iri) => [iri, new Set([iri])]));
    const parents = new Map(iris.map(iri => [iri, [] as string[]]));
    const allOwners = new Set(iris);
    for (const { class: child, owner, direct } of ancestry) {
      owners.get(child.value)?.add(owner.value);
      if (direct?.value === 'true' && child.value !== owner.value) parents.get(child.value)?.push(owner.value);
      allOwners.add(owner.value);
    }
    const ownerIris = [...allOwners];
    const [restrictions, properties, enumerations] = await Promise.all([
      selectIris(CLASS_RESTRICTIONS_QUERY, ownerIris),
      selectIris(CLASS_PROPERTIES_QUERY, ownerIris),
      selectIris(ENUMERATIONS_QUERY, iris)
    ]);
    const enumerated = new Set(enumerations.map((row) => row.owner.value));
    const declarations = new Map<string, SparqlRow[]>();
    for (const row of [...restrictions, ...properties]) {
      const list = declarations.get(row.owner.value) ?? [];
      list.push(row);
      declarations.set(row.owner.value, list);
    }
    const direct = new Map<string, Pick<ClassMetadata, 'restrictions' | 'properties'>>();
    for (const [owner, items] of declarations) {
      direct.set(owner, {
        restrictions: this.normalizeRestrictions(items),
        properties: items.filter((item) => item.property).map((item) => ({
          property: item.property.value, range: item.range?.value, datatype: item.datatype?.value === 'true'
        }))
      });
    }
    for (const [iri, ancestors] of owners) {
      const own = direct.get(iri);
      const effective: ClassMetadata = {
        superclasses: parents.get(iri)!,
        restrictions: [...(own?.restrictions ?? [])], properties: [...(own?.properties ?? [])],
        enumeration: enumerated.has(iri),
        classifier: [...ancestors].some((ancestor) => /(?:^|[#/:])Classifier$/.test(ancestor))
      };
      const ownRestrictions = new Set(effective.restrictions.map((r) => JSON.stringify(r)));
      const ownProperties = new Set(effective.properties.map((p) => JSON.stringify(p)));
      for (const owner of ancestors) {
        const parent = direct.get(owner);
        if (owner === iri || !parent) continue;
        for (const restriction of parent.restrictions) {
          if (!ownRestrictions.has(JSON.stringify(restriction))) {
            effective.restrictions.push({ ...restriction, inheritedFrom: owner });
          }
        }
        for (const property of parent.properties) {
          if (!ownProperties.has(JSON.stringify(property))) {
            effective.properties.push({ ...property, inheritedFrom: owner });
          }
        }
      }
      result.set(iri, effective);
    }
    return result;
  }

  private resolveEntityType(typeIris: Set<string>): EntityType {
    for (const iri of typeIris) {
      if (CLASS_TYPE_IRIS.has(iri)) {
        return 'class';
      }
    }
    for (const iri of typeIris) {
      if (PROPERTY_TYPE_IRIS.has(iri)) {
        return 'property';
      }
    }
    return 'individual';
  }

  private normalizeAnnotations(rows: SparqlRow[], lang: string, iri: string): {
    labels: LiteralValue[];
    aliases: LiteralValue[];
    comment: LiteralValue;
    groups: EntityAnnotation[];
  } {
    const bestLabels = new Map<string, LiteralValue>();
    const compareLabels = compareByLanguage(lang);
    const seenValues = new Set<string>();
    const byPredicate = new Map<string, EntityAnnotation>();
    const labelPredicates = new Set([
      'http://www.w3.org/2000/01/rdf-schema#label',
      'http://www.w3.org/2004/02/skos/core#prefLabel'
    ]);
    const aliasPredicates = new Set([
      'http://www.w3.org/2004/02/skos/core#altLabel',
      'http://www.w3.org/2004/02/skos/core#hiddenLabel'
    ]);
    const commentPredicates = new Set([
      'http://www.w3.org/2000/01/rdf-schema#comment',
      'http://www.w3.org/2004/02/skos/core#definition'
    ]);

    const labels: LiteralValue[] = [];
    const aliases: LiteralValue[] = [];
    const parentNotes = new Set([
      ...commentPredicates,
      ...['note', 'scopeNote', 'example', 'editorialNote', 'historyNote', 'changeNote']
        .map((term) => `http://www.w3.org/2004/02/skos/core#${term}`)
    ]);
    const comments: LiteralValue[] = [];
    const seenLabels = new Set<string>();
    const seenAliases = new Set<string>();

    for (const row of rows) {
      const predicate = row.predicate?.value;
      const valueBinding = row.value;
      if (!predicate || !valueBinding) continue;
      const owner = row.owner?.value;
      const inheritedFrom = owner && owner !== iri ? owner : undefined;
      // Descriptions from parent classes give context. Identity, lifecycle and
      // ontology bookkeeping belong only to the entity that declares them.
      if (inheritedFrom && !parentNotes.has(predicate)
        && (predicate.startsWith('http://www.w3.org/') || predicate.startsWith('http://purl.org/dc/'))) continue;
      let group = byPredicate.get(predicate);
      if (!group) {
        group = { predicate, values: [] };
        byPredicate.set(predicate, group);
      }
      const title = row.propertyLabel;
      const previous = bestLabels.get(predicate);
      if (title?.type === 'literal' && (!previous || compareLabels(title, previous) < 0)) {
        bestLabels.set(predicate, title);
        group.label = title.value;
      }
      // Multiple labels on the property can repeat the same annotation in the result.
      const key = JSON.stringify([predicate, valueBinding, inheritedFrom]);
      if (seenValues.has(key)) continue;
      seenValues.add(key);
      group.values.push(inheritedFrom ? { ...valueBinding, inheritedFrom } : valueBinding);
      if (inheritedFrom || valueBinding.type !== 'literal') {
        continue;
      }
      const literal = toLiteral(valueBinding);
      if (labelPredicates.has(predicate)) {
        const key = literalKey(literal);
        if (!seenLabels.has(key)) {
          seenLabels.add(key);
          labels.push(literal);
        }
        continue;
      }
      if (aliasPredicates.has(predicate)) {
        const key = literalKey(literal);
        if (!seenAliases.has(key)) {
          seenAliases.add(key);
          aliases.push(literal);
        }
        continue;
      }
      if (commentPredicates.has(predicate)) {
        comments.push(literal);
      }
    }

    const comment = this.pickBestComment(comments, lang);

    return {
      groups: Array.from(byPredicate.values()),
      labels: sortLiterals(labels),
      aliases: sortLiterals(aliases),
      comment
    };
  }

  private pickBestComment(comments: LiteralValue[], lang: string): LiteralValue {
    return pickByLanguage(comments, lang) ?? { value: '' };
  }

  private normalizeIriSet(rows: SparqlRow[], key: keyof SparqlRow): string[] {
    const iris = new Set<string>();
    for (const row of rows) {
      const binding = row[key];
      if (binding?.type === 'iri' && !binding.value.startsWith('urn:blank:')) {
        iris.add(binding.value);
      }
    }
    return Array.from(iris).sort();
  }

  private normalizeRestrictions(rows: SparqlRow[]): Restriction[] {
    const byRestriction = new Map<string, RestrictionBuilder>();

    for (const row of rows) {
      const restrictionId = row.restriction?.value;
      const predicate = row.predicate;
      const object = row.object;
      if (!restrictionId || predicate?.type !== 'iri' || !object) {
        continue;
      }
      const builder = byRestriction.get(restrictionId) ?? {
        property: undefined,
        some: undefined,
        all: undefined,
        hasValue: undefined,
        minQualified: undefined,
        min: undefined,
        maxQualified: undefined,
        max: undefined,
        exactQualified: undefined,
        exact: undefined,
        onClass: undefined,
        onDataRange: undefined
      };

      switch (predicate.value) {
        case OWL_ON_PROPERTY_IRI: {
          if (object.type === 'iri') {
            builder.property = object.value;
          }
          break;
        }
        case OWL_SOME_VALUES_FROM_IRI: {
          builder.some = toRestrictionValue(object);
          break;
        }
        case OWL_ALL_VALUES_FROM_IRI: {
          builder.all = toRestrictionValue(object);
          break;
        }
        case OWL_HAS_VALUE_IRI: {
          builder.hasValue = toRestrictionValue(object);
          break;
        }
        case OWL_MIN_QUALIFIED_CARDINALITY_IRI: {
          builder.minQualified ??= parseCardinality(object);
          break;
        }
        case OWL_MIN_CARDINALITY_IRI: {
          builder.min ??= parseCardinality(object);
          break;
        }
        case OWL_MAX_QUALIFIED_CARDINALITY_IRI: {
          builder.maxQualified ??= parseCardinality(object);
          break;
        }
        case OWL_MAX_CARDINALITY_IRI: {
          builder.max ??= parseCardinality(object);
          break;
        }
        case OWL_QUALIFIED_CARDINALITY_IRI: {
          builder.exactQualified ??= parseCardinality(object);
          break;
        }
        case OWL_CARDINALITY_IRI: {
          builder.exact ??= parseCardinality(object);
          break;
        }
        case OWL_ON_CLASS_IRI: {
          if (object.type === 'iri') {
            builder.onClass = object.value;
          }
          break;
        }
        case OWL_ON_DATA_RANGE_IRI: {
          if (object.type === 'iri') {
            builder.onDataRange = object.value;
          }
          break;
        }
        default:
          break;
      }

      byRestriction.set(restrictionId, builder);
    }

    const results: Restriction[] = [];

    for (const builder of byRestriction.values()) {
      const { property } = builder;
      if (!property) {
        continue;
      }
      if (builder.some) {
        results.push({ kind: 'some', property, target: builder.some });
      }
      if (builder.all) {
        results.push({ kind: 'all', property, target: builder.all });
      }
      if (builder.hasValue) {
        results.push({ kind: 'hasValue', property, value: builder.hasValue });
      }

      const qualifier = builder.onClass
        ? ({ type: 'iri', value: builder.onClass } satisfies RestrictionTarget)
        : builder.onDataRange
          ? ({ type: 'datatype', value: builder.onDataRange } satisfies RestrictionTarget)
          : undefined;

      const minCardinality = builder.minQualified ?? builder.min;
      if (typeof minCardinality === 'number') {
        results.push(
          qualifier
            ? { kind: 'min', property, cardinality: minCardinality, target: qualifier }
            : { kind: 'min', property, cardinality: minCardinality, ...(builder.minQualified !== undefined && { qualified: true }) }
        );
      }

      const maxCardinality = builder.maxQualified ?? builder.max;
      if (typeof maxCardinality === 'number') {
        results.push(
          qualifier
            ? { kind: 'max', property, cardinality: maxCardinality, target: qualifier }
            : { kind: 'max', property, cardinality: maxCardinality, ...(builder.maxQualified !== undefined && { qualified: true }) }
        );
      }

      const exactCardinality = builder.exactQualified ?? builder.exact;
      if (typeof exactCardinality === 'number') {
        results.push(
          qualifier
            ? { kind: 'exact', property, cardinality: exactCardinality, target: qualifier }
            : { kind: 'exact', property, cardinality: exactCardinality, ...(builder.exactQualified !== undefined && { qualified: true }) }
        );
      }
    }

    return results.sort(restrictionSorter);
  }
}

type RestrictionBuilder = {
  property: string | undefined;
  some: RestrictionValue | undefined;
  all: RestrictionValue | undefined;
  hasValue: RestrictionValue | undefined;
  minQualified: number | undefined;
  min: number | undefined;
  maxQualified: number | undefined;
  max: number | undefined;
  exactQualified: number | undefined;
  exact: number | undefined;
  onClass: string | undefined;
  onDataRange: string | undefined;
};

function restrictionSorter(a: Restriction, b: Restriction): number {
  if (a.property !== b.property) {
    return a.property.localeCompare(b.property);
  }
  const kindOrder: Record<Restriction['kind'], number> = {
    all: 0,
    some: 1,
    hasValue: 2,
    min: 3,
    max: 4,
    exact: 5
  };
  const orderA = kindOrder[a.kind];
  const orderB = kindOrder[b.kind];
  if (orderA !== orderB) {
    return orderA - orderB;
  }
  if ('cardinality' in a && 'cardinality' in b) {
    return a.cardinality - b.cardinality;
  }
  if ('target' in a && 'target' in b) {
    return compareRestrictionTargets(a.target, b.target);
  }
  if ('target' in a && !('target' in b)) {
    return -1;
  }
  if (!('target' in a) && 'target' in b) {
    return 1;
  }
  return 0;
}

function compareRestrictionTargets(
  a: RestrictionTarget | RestrictionValue | undefined,
  b: RestrictionTarget | RestrictionValue | undefined
): number {
  if (!a || !b) {
    return 0;
  }
  const valueA = 'value' in a ? a.value : '';
  const valueB = 'value' in b ? b.value : '';
  if (valueA !== valueB) {
    return valueA.localeCompare(valueB);
  }
  const typeA = 'type' in a ? a.type : '';
  const typeB = 'type' in b ? b.type : '';
  return typeA.localeCompare(typeB);
}
