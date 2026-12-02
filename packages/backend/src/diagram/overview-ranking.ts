import type { DiagramEdgeKind, OverviewMethod } from '@acme/shared';
import { namespaceOf } from '../sparql/iri.js';

export interface Relation {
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

const ASSOCIATION_WEIGHT = 3;
interface Neighbor { id: number; weight: number }
interface Concept {
  iri: string;
  namespace: string;
  neighbors: Neighbor[];
  properties: Set<string>;
  weight: number;
}

function classGraph(classes: Iterable<string>, relations: Relation[]): Concept[] {
  const iris = [...classes].sort(compareIri);
  const ids = new Map(iris.map((iri, i) => [iri, i]));
  const links = iris.map(() => new Map<number, number>());
  const properties = iris.map(() => new Set<string>());
  for (const { source, target, kind, property } of relations) {
    const a = ids.get(source), b = ids.get(target);
    if (a === undefined || b === undefined || a === b) continue;
    const association = kind !== 'subClassOf';
    if (association) properties[a].add(property);
    // Repeated OWL restrictions describe the same neighbor. Use the strongest
    // connection once, in both directions, for measuring structural importance.
    const weight = Math.max(association ? ASSOCIATION_WEIGHT : 1, links[a].get(b) ?? 0);
    links[a].set(b, weight);
    links[b].set(a, weight);
  }
  return iris.map((iri, i) => ({
    iri, namespace: namespaceOf(iri),
    neighbors: Array.from(links[i], ([id, weight]) => ({ id, weight })), properties: properties[i],
    weight: Array.from(links[i].values()).reduce((sum, w) => sum + w, 0),
  }));
}

function pageRank(nodes: Concept[]): Float64Array {
  const n = nodes.length, damping = 0.85;
  let scores = new Float64Array(n).fill(1 / n);
  for (let step = 0; step < 60; step++) {
    let danglingMass = 0;
    for (let i = 0; i < n; i++) {
      if (!nodes[i].weight) danglingMass += scores[i];
    }
    const next = new Float64Array(n).fill((1 - damping + damping * danglingMass) / n);
    for (let i = 0; i < n; i++) {
      const { neighbors, weight } = nodes[i];
      for (const link of neighbors) next[link.id] += damping * scores[i] * link.weight / weight;
    }
    let change = 0;
    for (let i = 0; i < n; i++) change += Math.abs(next[i] - scores[i]);
    scores = next;
    if (change < 1e-8) break;
  }
  return scores;
}

// Multi-source BFS finds how many of the remaining places a real connecting
// path costs. A separate component can start its own part of the summary.
function pathsFromSelected(nodes: Concept[], selected: Set<number>) {
  const distance = new Int32Array(nodes.length).fill(-1);
  const previous = new Int32Array(nodes.length).fill(-1);
  const queue = [...selected];
  for (const id of queue) distance[id] = 0;
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const neighbor of nodes[id].neighbors) {
      if (distance[neighbor.id] !== -1) continue;
      distance[neighbor.id] = distance[id] + 1;
      previous[neighbor.id] = id;
      queue.push(neighbor.id);
    }
  }
  return { distance, previous };
}

function coverageGain(node: Concept, covered: Set<number>, usedProperties: Set<string>, relativeInfluence: number) {
  let associations = 0, hierarchy = 0, properties = 0;
  for (const link of node.neighbors) {
    if (covered.has(link.id)) continue;
    if (link.weight === ASSOCIATION_WEIGHT) associations++;
    else hierarchy++;
  }
  for (const property of node.properties) {
    if (!usedProperties.has(property)) properties++;
  }
  // Favor previously unrepresented domain links and the different things
  // a class says about them. Logarithms limit the advantage of large taxonomies.
  return Math.log2(1 + associations) + 0.25 * Math.log2(1 + hierarchy)
    + 0.65 * Math.log2(1 + properties) + 0.32 * Math.log2(1 + relativeInfluence);
}

function elevatorPitch(nodes: Concept[], influence: Float64Array, limit: number): string[] {
  // Among equally short paths, explore domain relationships and influential connectors first.
  for (const n of nodes) n.neighbors.sort((a, b) => b.weight - a.weight || influence[b.id] - influence[a.id] || a.id - b.id);
  const selected = new Set<number>(), covered = new Set<number>();
  const usedProperties = new Set<string>(), namespaceCounts = new Map<string, number>();
  while (selected.size < Math.min(limit, nodes.length)) {
    const { distance, previous } = pathsFromSelected(nodes, selected);
    let best = -1, bestScore = -1;
    for (const [id, node] of nodes.entries()) {
      if (selected.has(id) || distance[id] > limit - selected.size) continue;
      const gain = coverageGain(node, covered, usedProperties, nodes.length * influence[id]);
      // Starting another component trades off against following a path with
      // two intermediate classes. Both compete on the coverage they add.
      const extraSteps = distance[id] < 0 ? (selected.size ? 2 : 0) : distance[id] - 1;
      const pathPenalty = 1 + 0.22 * extraSteps;
      const namespacePenalty = 1 + 0.45 * (namespaceCounts.get(node.namespace) ?? 0);
      const score = gain / pathPenalty / namespacePenalty;
      if (score > bestScore) {
        best = id;
        bestScore = score;
      }
    }
    if (best === -1) break;
    const path: number[] = [];
    for (let id = best; id !== -1 && !selected.has(id); id = previous[id]) path.push(id);
    for (const id of path.reverse()) {
      const node = nodes[id];
      selected.add(id);
      covered.add(id);
      for (const link of node.neighbors) covered.add(link.id);
      for (const p of node.properties) usedProperties.add(p);
      namespaceCounts.set(node.namespace, (namespaceCounts.get(node.namespace) ?? 0) + 1);
    }
  }
  return [...selected].map(id => nodes[id].iri);
}

export function selectOverviewClasses(classes: Set<string>, relations: Relation[], method: OverviewMethod, limit: number): string[] {
  if (!classes.size || limit <= 0) return [];
  if (method === 'hubs') return rankClasses(classes, relations).slice(0, limit);
  const nodes = classGraph(classes, relations);
  const influence = pageRank(nodes);
  if (method === 'pitch') return elevatorPitch(nodes, influence, limit);
  const order = nodes.map((_, i) => i).sort((a, b) => influence[b] - influence[a] || a - b);
  return order.slice(0, limit).map(id => nodes[id].iri);
}

/** The caller supplies declarations between the selected classes. */
export function selectOverviewRelations(classes: string[], included: Relation[], method: OverviewMethod, limit: number): Relation[] {
  const byIri = (a: Relation, b: Relation) => compareIri(a.source, b.source) || compareIri(a.target, b.target)
    || compareIri(a.property, b.property) || compareIri(a.kind, b.kind) || (a.cardinality ?? 0) - (b.cardinality ?? 0);
  if (method !== 'pitch') {
    return included.sort((a, b) => Number(b.kind === 'subClassOf') - Number(a.kind === 'subClassOf') || byIri(a, b)).slice(0, limit);
  }
  // Pitch adds each connecting path in order. Reserve an edge to an earlier
  // class for every step before spending the budget on additional links.
  const index = new Map(classes.map((iri, i) => [iri, i]));
  const later = (r: Relation) => Math.max(index.get(r.source)!, index.get(r.target)!);
  included.sort((a, b) => later(a) - later(b) || Number(a.kind === 'subClassOf') - Number(b.kind === 'subClassOf') || byIri(a, b));
  const backbone: Relation[] = [], extra: Relation[] = [], loops: Relation[] = [];
  const pairs = new Set<number>(), attached = new Set<number>(), linked = new Set<string>();
  for (const r of included) {
    const a = index.get(r.source)!, b = index.get(r.target)!;
    const laterClass = Math.max(a, b), pair = Math.min(a, b) * classes.length + laterClass;
    if (pairs.has(pair)) continue;
    pairs.add(pair);
    if (a === b) { loops.push(r); continue; }
    linked.add(r.source);
    linked.add(r.target);
    if (attached.has(laterClass)) extra.push(r);
    else {
      attached.add(laterClass);
      backbone.push(r);
    }
  }
  return [...backbone, ...extra, ...loops.filter(r => !linked.has(r.source))].slice(0, limit);
}
