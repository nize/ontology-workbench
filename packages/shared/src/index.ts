import type { OverviewMethod, OverviewSize } from './overview.js';

export interface TypeTreeNode {
  iri: string;
  label: string;
  hasChildren: boolean;
  childCount: number;
  /** Number of named individuals declared by rdf:type or owl:oneOf for this class. */
  individualCount?: number;
  /** Direct parents in display order, included for multiply inherited classes. */
  parents?: { iri: string; label: string }[];
  primaryParent?: string | null;
  /** Set on filtered trees: true when the label matched, false for ancestors kept for context. */
  matched?: boolean;
  children: TypeTreeNode[];
}

export type EntityType = 'class' | 'property' | 'individual';

export type SearchHighlightField = 'label' | 'alias' | 'comment';

export interface SearchHighlight {
  field: SearchHighlightField;
  snippet: string;
}

/** OWL flavour of a property; `undefined` for plain rdf:Property. */
export type PropertyKind = 'object' | 'datatype' | 'annotation';

/** How deprecated (owl:deprecated true) entities are treated by a search. */
export type DeprecatedFilter = 'include' | 'exclude' | 'only';

/** Metadata filters for `GET /search`. Values within one filter are OR-ed; filters are AND-ed. */
export interface SearchFilters {
  types?: EntityType[];
  /** rdfs:isDefinedBy targets (the ontology or module that defines the entity). */
  definedBy?: string[];
  /** IRI namespaces: the entity IRI up to and including its last `#` or `/`. */
  namespaces?: string[];
  propertyKinds?: PropertyKind[];
  /** Classes an individual is a direct rdf:type of. */
  instanceOf?: string[];
  deprecated?: DeprecatedFilter;
  /** Which text fields the query is matched against; all of them when empty. */
  fields?: SearchHighlightField[];
}

export type SearchFacetName = 'type' | 'definedBy' | 'namespace' | 'propertyKind' | 'instanceOf' | 'deprecated';

export interface SearchFacetValue {
  value: string;
  label: string;
  count: number;
}

/**
 * Counts per filter value for the current query. Each facet is counted with every
 * other filter applied but not its own, so the counts show what selecting a value adds.
 */
export type SearchFacets = Record<SearchFacetName, SearchFacetValue[]>;

export interface SearchHit {
  iri: string;
  type: EntityType;
  label: string;
  comment: string;
  score: number;
  highlights: SearchHighlight[];
  deprecated?: boolean;
  definedBy?: string[];
  propertyKind?: PropertyKind;
  instanceOf?: string[];
}

export interface SearchResponse {
  query: string;
  limit: number;
  offset: number;
  total: number;
  hits: SearchHit[];
  /** Present when the request asked for facets (`facets=true`). */
  facets?: SearchFacets;
}

export interface IndividualSummary {
  iri: string;
  label: string;
}

export interface IndividualsPage {
  class: string;
  total: number;
  limit: number;
  offset: number;
  items: IndividualSummary[];
}

export type DiagramRestrictionKind = 'some' | 'all' | 'hasValue' | 'min' | 'max' | 'exact';

/** `instanceOf` links an individual to its class; `assertion` links two individuals. */
export type DiagramEdgeKind = DiagramRestrictionKind | 'instanceOf' | 'assertion' | 'subClassOf' | 'domainRange';

export type DiagramNodeKind = 'class' | 'individual';

export interface DiagramAttribute {
  property: string;
  label: string;
  value?: string;
  /** Preferred-language definition (skos:definition / rdfs:comment) of the attribute property. */
  definition?: string;
  /** Named target, if the attribute can also be represented by an edge. */
  targetIri?: string;
  kind: DiagramRestrictionKind | 'domainRange';
  cardinality?: number;
  /** IRI of the class that declares this inherited member. */
  inheritedFrom?: string;
}

export interface ClassProperty {
  property: string;
  range?: string;
  datatype: boolean;
  inheritedFrom?: string;
}

export interface DiagramNode {
  id: string;
  iri: string;
  label: string;
  /** Preferred-language definition (skos:definition / rdfs:comment) of this entity. */
  definition?: string;
  isCenter: boolean;
  kind: DiagramNodeKind;
  /** Direct named parents, including those outside the requested neighborhood. */
  superclasses?: string[];
  /** Distinct node IDs available in the one-step picker, before visibility filters. */
  neighbors?: { direct: string[]; inherited: string[] };
  attributes?: DiagramAttribute[];
  enumeration?: boolean;
  /** Open classifier hierarchy whose known individuals can be displayed as values. */
  classifier?: boolean;
}

export interface DiagramEdge {
  id: string;
  source: string;
  target: string;
  property: string;
  label?: string;
  kind: DiagramEdgeKind;
  /** The property is explicitly declared as an owl:TransitiveProperty. */
  transitive?: boolean;
  /** The declared opposite of the property. It names the link when read from its target to its source. */
  inverse?: { property: string; label: string };
  inheritedFrom?: string;
  cardinality?: number;
}

export interface DiagramResponse {
  center: string;
  radius: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  truncated: boolean;
  /** Present on generated overviews. Snapshots created before method selection used hubs. */
  overviewMethod?: OverviewMethod;
  overviewSize?: OverviewSize;
}

export * from './language.js';
export * from './overview.js';
export type { SavedDiagram } from './saved-diagram.js';

/** A language tag that occurs on labels or definitions in a workspace. */
export interface LanguageOption {
  /** Lower-cased BCP 47 tag, e.g. `en` or `sv`. */
  tag: string;
  /** Number of label/definition literals carrying this tag. */
  count: number;
}

export interface LanguagesResponse {
  /** The language used when none is chosen. */
  default: string;
  /** Tags found in the content, most used first; always includes `default`. */
  languages: LanguageOption[];
}

export interface EntityAnnotation {
  predicate: string;
  label?: string;
  values: {
    type: 'iri' | 'literal';
    value: string;
    language?: string;
    datatype?: string;
    inheritedFrom?: string;
  }[];
}

/** Public catalog. Repository endpoints and credentials stay on the backend. */
export interface OntologyCatalogResponse {
  /** Owner of browser preferences from the single-ontology workbench. */
  legacyOntologyId?: string;
  defaultId: string;
  ontologies: { id: string; label: string }[];
}

/** Shared application settings persisted in the common workbench repository. */
export interface WorkbenchSettings {
  /** Annotation predicate IRIs hidden from the entity details side panel. */
  excludedAnnotations: string[];
}

/** Annotation property available in the active ontology. */
export interface AnnotationPropertyOption {
  iri: string;
  label?: string;
}
