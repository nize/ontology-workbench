import type { DiagramEdge, DiagramNode, DiagramResponse } from "@acme/shared"

/**
 * An edge that replaces a path running through one or more hidden nodes.
 * For A -p-> H -q-> B the visible label uses properties [p, q] and via [H].
 * Transitive runs collapse to one step. The tooltip retains the full path.
 */
export interface DerivedEdge {
  id: string
  source: string
  target: string
  properties: string[]
  via: string[]
  tooltip: string
}

export interface VisibleDiagram {
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  derivedEdges: DerivedEdge[]
}

/** Longest chain of hidden nodes a derived edge may pass through. */
const MAX_HIDDEN_CHAIN = 8

export function edgeLabel(edge: DiagramEdge): string {
  return edge.label || edge.property
}

// A declaration can replace an inherited member only when the reader can
// follow subclass arrows all the way from this class to the declaring class.
function visibleAncestors(edges: DiagramEdge[], hidden: Set<string>) {
  const parents = new Map<string, string[]>()
  for (const edge of edges) {
    if (edge.kind !== "subClassOf" || edge.inheritedFrom || hidden.has(edge.source) || hidden.has(edge.target)) continue
    const list = parents.get(edge.source) ?? []
    list.push(edge.target)
    parents.set(edge.source, list)
  }
  const cache = new Map<string, Set<string>>()
  return (source: string) => {
    const known = cache.get(source)
    if (known) return known
    const ancestors = new Set(parents.get(source))
    // Set iteration visits newly added parents once, including in cyclic hierarchies.
    for (const id of ancestors) {
      for (const parent of parents.get(id) ?? []) ancestors.add(parent)
    }
    cache.set(source, ancestors)
    return ancestors
  }
}

function resolveDeclarations(data: DiagramResponse, hidden: Set<string>, showInherited: boolean) {
  const byIri = new Map(data.nodes.map(n => [n.iri, n]))
  const ancestors = visibleAncestors(data.edges, hidden)
  const visibleOwner = (source: string, iri?: string) => {
    const node = iri ? byIri.get(iri) : undefined
    return node && ancestors(source).has(node.id) ? node.id : undefined
  }
  const signature = (source: string, target: string, property: string, kind: string, cardinality?: number, owner?: string) =>
    JSON.stringify([source, target, property, kind, cardinality, owner])
  const edges = new Map<string, DiagramEdge>()
  for (const edge of data.edges) {
    const owner = visibleOwner(edge.source, edge.inheritedFrom)
    const source = owner ?? edge.source
    const inheritedFrom = owner ? undefined : edge.inheritedFrom
    const key = signature(source, edge.target, edge.property, edge.kind, edge.cardinality, inheritedFrom)
    if (!edges.has(key) || !owner) {
      // The parent can be a boundary node that contributed no explicit edges.
      edges.set(key, owner ? { ...edge, id: `declaration:${key}`, source, inheritedFrom } : edge)
    }
  }
  const nodes = data.nodes.map(node => {
    if (!node.attributes?.length) return node
    const attributes = node.attributes.filter(field => {
      if (field.inheritedFrom && (!showInherited || visibleOwner(node.id, field.inheritedFrom))) return false
      const target = field.targetIri && byIri.get(field.targetIri)
      return !target || (!hidden.has(target.id) &&
        !edges.has(signature(node.id, target.id, field.property, field.kind, field.cardinality, field.inheritedFrom)))
    })
    return { ...node, attributes }
  })
  return { nodes, edges: [...edges.values()] }
}

export interface RelationshipFilters {
  showInherited?: boolean
  showIndirect?: boolean
}

/**
 * Removes hidden nodes from a diagram. Edges whose endpoints are both visible
 * are kept; every directed path that leaves a visible node, runs through
 * hidden nodes only and arrives at another visible node becomes a derived edge.
 * The center node is never hidden.
 */
export function applyHiddenNodes(data: DiagramResponse, hiddenIds: ReadonlySet<string>,
  { showInherited = true, showIndirect = true }: RelationshipFilters = {}): VisibleDiagram {
  const isHidden = (node: DiagramNode) => hiddenIds.has(node.id) && !node.isCenter
  const hidden = new Set(data.nodes.filter(isHidden).map((n) => n.id))
  const resolved = resolveDeclarations(data, hidden, showInherited)
  const direct = resolved.edges.filter(e => !hidden.has(e.source) && !hidden.has(e.target))
  const filtered = new Set<string>()
  const include = (path: DiagramEdge[]) => {
    const allowed = (showIndirect || path.length === 1) && (showInherited || !path.some(e => e.inheritedFrom))
    if (!allowed) {
      filtered.add(path[0].source)
      filtered.add(path[path.length - 1].target)
    }
    return allowed
  }
  const edges = direct.filter(edge => include([edge]))
  const derivedEdges = hidden.size ? derivePaths(resolved, hidden, direct, include) : []

  // Only prune nodes that lost their last link to a filter. A diagram can
  // already contain standalone classes, especially in an overview.
  for (const edge of [...edges, ...derivedEdges]) {
    filtered.delete(edge.source)
    filtered.delete(edge.target)
  }
  const nodes = resolved.nodes.filter(n => n.isCenter || (!hidden.has(n.id) && !filtered.has(n.id)))
  return { nodes, edges, derivedEdges }
}

function simplifyPath(path: DiagramEdge[]) {
  const steps: DiagramEdge[] = []
  for (const edge of path) {
    const previous = steps.at(-1)
    const hierarchy = edge.kind === "subClassOf" && (previous?.kind === "subClassOf" || previous?.kind === "instanceOf")
    const transitive = previous?.property === edge.property && (edge.transitive || previous.transitive)
    if (previous && (hierarchy || transitive)) {
      steps[steps.length - 1] = { ...previous, target: edge.target }
    } else {
      steps.push(edge)
    }
  }
  return steps
}

function derivePaths(resolved: Pick<DiagramResponse, "nodes" | "edges">, hidden: Set<string>, direct: DiagramEdge[],
  include: (path: DiagramEdge[]) => boolean) {
  const labelOf = new Map(resolved.nodes.map(n => [n.id, n.label]))
  const outgoing = new Map<string, DiagramEdge[]>()
  for (const edge of resolved.edges) {
    const list = outgoing.get(edge.source)
    if (list) list.push(edge)
    else outgoing.set(edge.source, [edge])
  }

  const derived = new Map<string, DerivedEdge>()
  const walk = (start: string, current: string, path: DiagramEdge[]) => {
    for (const edge of outgoing.get(current) ?? []) {
      if (!hidden.has(edge.target)) {
        if (edge.target === start) continue
        if (path.every(e => e.kind === "subClassOf") && direct.some(e => e.source === start && e.target === edge.target
          && e.property === edge.property && e.kind === edge.kind && e.cardinality === edge.cardinality)) continue
        const fullPath = [...path, edge]
        if (!include(fullPath)) continue
        const steps = simplifyPath(fullPath)
        const key = JSON.stringify([start, ...steps.map(e => [e.property, e.target])])
        const tooltip = [...path.flatMap(e => [edgeLabel(e), labelOf.get(e.target)]), edgeLabel(edge)].join(" → ")
        const existing = derived.get(key)
        if (existing) {
          if (!existing.tooltip.split("\n").includes(tooltip)) existing.tooltip += "\n" + tooltip
        } else {
          derived.set(key, {
            // Stable across recomputes so the diagram can diff by id.
            id: `derived:${key}`,
            source: start,
            target: edge.target,
            properties: steps.map(edgeLabel),
            via: steps.slice(0, -1).map(e => labelOf.get(e.target) ?? e.target),
            tooltip,
          })
        }
        continue
      }
      if (path.length >= MAX_HIDDEN_CHAIN || path.some(e => e.target === edge.target)) continue
      walk(start, edge.target, [...path, edge])
    }
  }

  for (const edge of resolved.edges) {
    if (!hidden.has(edge.source) && hidden.has(edge.target)) walk(edge.source, edge.target, [edge])
  }

  return [...derived.values()]
}
