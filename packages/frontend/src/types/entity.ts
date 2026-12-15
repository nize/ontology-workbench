import type { ClassProperty, EntityAnnotation } from '@acme/shared';

export type EntityType = 'class' | 'property' | 'individual';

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

export interface EntityDetails {
  iri: string;
  type: EntityType;
  labels: LiteralValue[];
  aliases: LiteralValue[];
  annotations: EntityAnnotation[];
  comment: LiteralValue;
  superclasses: string[];
  ancestors?: { iri: string; distance: number; label?: string; otherLabels?: string[] }[];
  restrictions: Restriction[];
  inheritedRestrictions?: (Restriction & { inheritedFrom: string })[];
  properties?: ClassProperty[];
  domain: string[];
  range: string[];
  subPropertyOf: string[];
  types: string[];
}
