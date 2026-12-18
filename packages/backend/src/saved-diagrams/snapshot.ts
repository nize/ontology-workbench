import { isOverviewMethod, isOverviewSize, type SavedDiagram } from '@acme/shared';

export const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;
const restrictionKinds = ['some', 'all', 'hasValue', 'min', 'max', 'exact', 'domainRange'];
const edgeKinds = [...restrictionKinds, 'subClassOf', 'instanceOf', 'assertion'];

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function position(value: unknown): boolean {
  return record(value) && Number.isFinite(value.x) && Number.isFinite(value.y);
}

function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
}

function optionalCount(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
}

function attribute(value: unknown): boolean {
  return record(value) && typeof value.property === 'string' && typeof value.label === 'string'
    && typeof value.kind === 'string' && restrictionKinds.includes(value.kind)
    && optionalString(value.value) && optionalString(value.definition) && optionalString(value.targetIri)
    && optionalString(value.inheritedFrom) && optionalCount(value.cardinality);
}

function graph(value: unknown): boolean {
  if (!record(value) || typeof value.center !== 'string' || typeof value.truncated !== 'boolean'
    || (value.overviewMethod !== undefined && !isOverviewMethod(value.overviewMethod))
    || (value.overviewSize !== undefined && !isOverviewSize(value.overviewSize))
    || typeof value.radius !== 'number' || ![0, 1, 2].includes(value.radius)
    || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) return false;
  const nodeIds = new Set<string>();
  for (const node of value.nodes) {
    if (!record(node) || typeof node.id !== 'string' || !node.id || nodeIds.has(node.id)
      || typeof node.iri !== 'string' || typeof node.label !== 'string' || !optionalString(node.definition)
      || typeof node.isCenter !== 'boolean'
      || (node.kind !== 'class' && node.kind !== 'individual')
      || (node.superclasses !== undefined && !strings(node.superclasses))
      || (node.neighbors !== undefined && (!record(node.neighbors)
        || !strings(node.neighbors.direct) || !strings(node.neighbors.inherited)))
      || (node.classifier !== undefined && typeof node.classifier !== 'boolean')
      || (node.enumeration !== undefined && typeof node.enumeration !== 'boolean')
      || (node.attributes !== undefined && !(Array.isArray(node.attributes) && node.attributes.every(attribute)))) {
      return false;
    }
    nodeIds.add(node.id);
  }
  const edgeIds = new Set<string>();
  for (const edge of value.edges) {
    if (!record(edge) || typeof edge.id !== 'string' || !edge.id || edgeIds.has(edge.id)
      || typeof edge.source !== 'string' || !nodeIds.has(edge.source)
      || typeof edge.target !== 'string' || !nodeIds.has(edge.target)
      || typeof edge.property !== 'string' || typeof edge.kind !== 'string' || !edgeKinds.includes(edge.kind)
      || (edge.transitive !== undefined && typeof edge.transitive !== 'boolean')
      || (edge.inverse !== undefined && (!record(edge.inverse)
        || typeof edge.inverse.property !== 'string' || typeof edge.inverse.label !== 'string'))
      || !optionalString(edge.label) || !optionalString(edge.inheritedFrom) || !optionalCount(edge.cardinality)) {
      return false;
    }
    edgeIds.add(edge.id);
  }
  return true;
}

export function isSavedDiagram(value: unknown): value is SavedDiagram {
  if (!record(value) || value.version !== 1 || !graph(value.graph)
    || !record(value.positions) || !Object.values(value.positions).every(position)
    || !strings(value.hiddenIds) || !strings(value.expandedIds) || !strings(value.unfoldedIds)
    || (value.omittedIds !== undefined && !strings(value.omittedIds))
    || (value.allRowIds !== undefined && !strings(value.allRowIds))
    || !record(value.options) || typeof value.options.cardinalities !== 'boolean' || typeof value.options.uml !== 'boolean'
    || (value.options.showInherited !== undefined && typeof value.options.showInherited !== 'boolean')
    || (value.options.showIndirect !== undefined && typeof value.options.showIndirect !== 'boolean')
    || !record(value.layoutPreferences)
    || !Object.values(value.layoutPreferences).every(dir =>
      typeof dir === 'string' && ['up', 'down', 'left', 'right'].includes(dir))) {
    return false;
  }
  const viewport = value.viewport;
  return viewport === undefined || (record(viewport) && position(viewport)
    && typeof viewport.zoom === 'number' && Number.isFinite(viewport.zoom) && viewport.zoom > 0);
}
