import type { DiagramAttribute, DiagramEdge, DiagramNode, DiagramResponse } from "@acme/shared"
import { applyHiddenNodes, edgeLabel, type DerivedEdge, type RelationshipFilters } from "./diagram-hide"
import type { LayoutNode } from "./diagram-layout"
import { partDirection } from "./relationship-preferences"

export type ViewOptions = RelationshipFilters & { cardinalities: boolean; compact: boolean }

export const INITIAL_NODE_LIMIT = 12

// Keep the one-step candidates separate from diagram edges. A known link
// may come from the opposite endpoint, or from an older saved diagram.
export function neighborCandidates(graph: DiagramResponse, showInherited = true) {
  const candidates = new Map<string, Set<string>>()
  for (const { id, neighbors } of graph.nodes) {
    const ids = new Set(neighbors?.direct)
    if (showInherited) for (const other of neighbors?.inherited ?? []) ids.add(other)
    candidates.set(id, ids)
  }
  for (const edge of graph.edges) {
    if (edge.source === edge.target || (!showInherited && edge.inheritedFrom)) continue
    candidates.get(edge.source)?.add(edge.target)
    candidates.get(edge.target)?.add(edge.source)
  }
  return candidates
}

export function neighborCounts(graph: DiagramResponse, shownIds: ReadonlySet<string>, showInherited = true) {
  const counts = new Map<string, number>()
  for (const [id, neighbors] of neighborCandidates(graph, showInherited)) {
    if (!shownIds.has(id)) continue
    let count = 0
    for (const other of neighbors) if (other !== id && !shownIds.has(other)) count++
    if (count) counts.set(id, count)
  }
  return counts
}

// Keep the focus and prioritize direct links. Preserve the service's ordering
// within each group (it already prioritizes the immediate hierarchy).
export function initialOmissions(graph: DiagramResponse): Set<string> {
  const center = graph.nodes.find(n => n.isCenter)
  if (!center || graph.radius !== 1 || graph.nodes.length <= INITIAL_NODE_LIMIT) return new Set()
  const direct = new Set<string>()
  for (const edge of graph.edges) {
    if (edge.inheritedFrom) continue
    if (edge.source === center.id) direct.add(edge.target)
    if (edge.target === center.id) direct.add(edge.source)
  }
  const neighbors = graph.nodes.filter(n => n !== center)
  neighbors.sort((a, b) => Number(direct.has(b.id)) - Number(direct.has(a.id)))
  return new Set(neighbors.slice(INITIAL_NODE_LIMIT - 1).map(n => n.id))
}

// Omitted candidates have never been on the canvas. Unlike manually hidden
// nodes they must not create indirect paths between displayed nodes.
export function withoutOmissions(graph: DiagramResponse, omitted: ReadonlySet<string>) {
  if (!omitted.size) return graph
  const excluded = graph.nodes.filter(n => omitted.has(n.id) && !n.isCenter)
  const ids = new Set(excluded.map(n => n.id))
  const iris = new Set(excluded.map(n => n.iri))
  const nodes = graph.nodes.filter(n => !ids.has(n.id)).map(n => !n.attributes ? n : {
    ...n, attributes: n.attributes.filter(a => !a.targetIri || !iris.has(a.targetIri)),
  })
  return { ...graph, nodes, edges: graph.edges.filter(e => !ids.has(e.source) && !ids.has(e.target)) }
}

export function mergeNeighborhood(graph: DiagramResponse, addition: DiagramResponse): DiagramResponse {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  for (const n of addition.nodes) {
    nodes.set(n.id, { ...nodes.get(n.id), ...n, isCenter: n.iri === graph.center })
  }
  // Two boundary nodes from separate one-step requests may now be adjacent.
  // Join only explicit parent/child pairs, never a shortcut to an ancestor.
  const hierarchyKey = (source: string, target: string) => `subClassOf:${JSON.stringify([source, target])}`
  const edges = new Map<string, DiagramEdge>()
  for (const edge of [...graph.edges, ...addition.edges]) {
    edges.set(edge.kind === "subClassOf" ? hierarchyKey(edge.source, edge.target) : edge.id, edge)
  }
  const byIri = new Map([...nodes.values()].map(n => [n.iri, n.id]))
  const added = new Set(addition.nodes.map(n => n.id))
  for (const child of nodes.values()) {
    for (const iri of child.superclasses ?? []) {
      const parent = byIri.get(iri)
      if (!parent || (!added.has(child.id) && !added.has(parent))) continue
      const id = hierarchyKey(child.id, parent)
      if (!edges.has(id)) edges.set(id, { id, source: child.id, target: parent, kind: "subClassOf",
        property: "http://www.w3.org/2000/01/rdf-schema#subClassOf", label: "subclass of" })
    }
  }
  return { ...graph, nodes: [...nodes.values()], edges: [...edges.values()], truncated: graph.truncated || addition.truncated }
}

// Only add the requested nodes. Unchecked candidates must not create hidden paths.
export function addNeighbors(graph: DiagramResponse, addition: DiagramResponse, ids: ReadonlySet<string>) {
  const keep = (node: DiagramNode) => node.iri === addition.center || ids.has(node.id)
  const nodes = addition.nodes.filter(keep)
  const endpoints = new Set(nodes.map(n => n.id))
  const edges = addition.edges.filter(e => endpoints.has(e.source) && endpoints.has(e.target))
  return mergeNeighborhood(graph, { ...addition, nodes, edges })
}

export function multiplicity(r: Pick<DiagramEdge, "kind" | "cardinality">) {
  switch (r.kind) {
    case "all": return "0..*"
    case "some": case "hasValue": return "1..*"
    case "min": return r.cardinality === undefined ? "" : `${r.cardinality}..*`
    case "max": return r.cardinality === undefined ? "" : `0..${r.cardinality}`
    case "exact": return r.cardinality?.toString() ?? ""
    default: return ""
  }
}

interface Member {
  text: string
  iri?: string
  provenance?: string
  definition?: string
  provenanceLabel?: string
}

export interface CanvasNode extends DiagramNode, LayoutNode {
  isCenter: boolean
  contentHeight: number
  titleHeight: number
  rows: Member[]
  foldLabel?: string
  moreLabel?: string
}

export interface CanvasEdge {
  id: string
  source: string
  target: string
  property?: string
  kind: string
  label: string
  labelLines?: string[]
  tooltip?: string
  inverse?: { property: string; label: string }
  cardinalityLabel?: string
  sourceCardinalityLabel?: string
  inheritedFrom?: string
}

/** Prefer distinct endpoints and predicates. The graph's selection order breaks ties. */
export function keyRelationships(nodes: CanvasNode[], edges: CanvasEdge[]) {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const candidates = edges.flatMap(edge => {
    const source = byId.get(edge.source), target = byId.get(edge.target)
    if (!source || !target || edge.inheritedFrom || edge.kind === "derived") return []
    return [{ edge, source, target }]
  })
  const examples: typeof candidates = []
  const seen = new Set<string>(), predicates = new Set<string>()
  while (examples.length < 3 && candidates.length) {
    let best = 0, highestScore = -1
    for (const [i, { edge, source, target }] of candidates.entries()) {
      const newEnds = Number(!seen.has(source.id)) + Number(target.id !== source.id && !seen.has(target.id))
      const score = 4 * newEnds + 2 * Number(!predicates.has(edge.property ?? edge.label)) + Number(edge.kind !== "subClassOf")
      if (score > highestScore) { highestScore = score; best = i }
    }
    const [example] = candidates.splice(best, 1)
    examples.push(example)
    seen.add(example.source.id)
    seen.add(example.target.id)
    predicates.add(example.edge.property ?? example.edge.label)
  }
  return examples
}

function attributeRow(a: DiagramAttribute, options: ViewOptions, labels: ReadonlyMap<string, string>): Member {
  const count = options.cardinalities ? multiplicity(a) : ""
  return {
    text: a.label + (a.value ? `: ${a.value}` : "") + (count ? ` [${count}]` : ""),
    iri: a.targetIri,
    provenance: a.inheritedFrom,
    ...(a.definition ? { definition: a.definition } : {}),
    ...(a.inheritedFrom ? { provenanceLabel: labels.get(a.inheritedFrom) } : {}),
  }
}

// The two visible cards supply the subject and final object. Each line
// connects the previous concept to the next hidden one, or to the target.
function indirectLabel(edge: DerivedEdge) {
  const clauses = edge.properties.map((property, i) => {
    const verb = property === "subclass of" ? "is a subclass of" : property === "instance of" ? "is an instance of" : property
    const relation = i === 0 ? property : `which ${verb}`
    return i < edge.via.length ? [relation, edge.via[i] + ","] : [relation]
  })
  const label = clauses.flat().join(" ")
  const limit = 32
  if (clauses.length === 1 && label.length <= limit) return { label }

  const labelLines = clauses.flatMap(parts => {
    const lines: string[] = []
    let line = ""
    // Break before a long class name, then at words, then inside a long identifier.
    const phrases = parts.flatMap(part => part.length > limit ? part.split(/\s+/) : [part])
    for (let phrase of phrases) {
      if (line && line.length + 1 + phrase.length > limit) {
        lines.push(line)
        line = ""
      }
      if (phrase.length > limit) {
        const chars = Array.from(phrase)
        let start = 0
        while (start + limit < chars.length) {
          lines.push(chars.slice(start, start + limit).join(""))
          start += limit
        }
        phrase = chars.slice(start).join("")
      }
      line = line ? `${line} ${phrase}` : phrase
    }
    return [...lines, line]
  })
  return { label, labelLines }
}

function graphNode(node: DiagramNode, items: Member[], foldLabel: string | undefined, showAll: boolean): CanvasNode {
  const rows = showAll ? items : items.slice(0, 4)
  const moreLabel = items.length <= 4 ? undefined : showAll ? "Show fewer" : `Show ${items.length - 4} more`
  const individual = node.kind === "individual"
  const padding = individual ? 34 : 24
  const textWidth = node.label.length * (node.isCenter ? 7.4 : 6.7)
  const titleWidth = Math.min(130, Math.max(30, textWidth))
  const rowWidth = rows.reduce((w, row) => Math.max(w, Math.min(192, row.text.length * 5.9 + 12)), 0)
  const width = Math.ceil(Math.max(titleWidth, rowWidth, foldLabel || moreLabel ? 90 : 0) + padding + 6)
  const lines = Math.min(5, Math.max(1, Math.ceil(textWidth / (width - padding - 4))))
  const titleHeight = lines * 15 + (individual ? 28 : 20)
  const height = titleHeight + rows.length * 16 + (Number(!!foldLabel) + Number(!!moreLabel)) * 17 + 2
  return { ...node, rows, foldLabel, moreLabel, width, titleHeight, shape: individual ? "ellipse" : "rectangle", height, contentHeight: height }
}

/** Connections that dock on the same side of a card need some distance to tell them and their labels apart. */
function withSpaceForLinks(nodes: CanvasNode[], edges: CanvasEdge[]) {
  const incoming = new Map<string, number>(), outgoing = new Map<string, number>()
  for (const { kind, source, target } of edges) {
    // The hierarchy docks above and below.
    if (kind === "subClassOf" || kind === "instanceOf" || source === target) continue
    outgoing.set(source, (outgoing.get(source) ?? 0) + 1)
    incoming.set(target, (incoming.get(target) ?? 0) + 1)
  }
  return nodes.map(node => {
    const links = Math.min(12, Math.max(incoming.get(node.id) ?? 0, outgoing.get(node.id) ?? 0))
    return { ...node, height: Math.max(node.contentHeight, 12 + links * 14) }
  })
}

/**
 * An ontology can state a relationship from both sides, with a property and its inverse. Pair such links, as they
 * are one line in the diagram. A direct statement represents the pair rather than an inherited one.
 */
function pairInverses(edges: DiagramEdge[]) {
  const between = new Map<string, DiagramEdge[]>()
  const key = (source: string, target: string) => JSON.stringify([source, target])
  for (const e of edges) between.set(key(e.source, e.target), [...between.get(key(e.source, e.target)) ?? [], e])
  const done = new Set<DiagramEdge>()
  return edges.flatMap((edge): { edge: DiagramEdge; opposite?: DiagramEdge }[] => {
    if (done.has(edge)) return []
    done.add(edge)
    const matches = (between.get(key(edge.target, edge.source)) ?? []).filter(e => !done.has(e) &&
      (edge.inverse?.property === e.property || e.inverse?.property === edge.property) &&
      (e.kind === "assertion") === (edge.kind === "assertion"))
    const other = matches.find(e => !e.inheritedFrom) ?? matches[0]
    if (!other) return [{ edge }]
    done.add(other)
    return [edge.inheritedFrom && !other.inheritedFrom ? { edge: other, opposite: edge } : { edge, opposite: other }]
  })
}

// Move only leaves into their owner. A shared node, a nested whole or a node
// on a path through a hidden entity must keep its own visible connections.
function inlineMembers(
  visible: ReturnType<typeof applyHiddenNodes>, expanded: ReadonlySet<string>, options: ViewOptions, labels: ReadonlyMap<string, string>
) {
  const groups = new Map<string, Member[]>()
  const owners = new Map<string, string>()
  if (!options.compact) return { groups, owners }
  const byId = new Map(visible.nodes.map(n => [n.id, n]))
  const standalone = new Set(expanded)
  for (const edge of visible.derivedEdges) {
    standalone.add(edge.source)
    standalone.add(edge.target)
  }
  const candidates = []
  for (const edge of visible.edges) {
    const value = edge.kind === "instanceOf"
    const direction = partDirection(edge.property) ?? partDirection(edgeLabel(edge))
    const reverse = value || direction === "part-to-whole"
    const owner = byId.get(reverse ? edge.target : edge.source)
    const member = byId.get(reverse ? edge.source : edge.target)
    if (!owner || !member || owner.kind !== "class" || member.isCenter || edge.kind === "subClassOf" ||
      (value ? !(owner.enumeration || owner.classifier) : !direction)) {
      standalone.add(edge.source)
      standalone.add(edge.target)
      continue
    }
    standalone.add(owner.id)
    if (owners.has(member.id) && owners.get(member.id) !== owner.id) standalone.add(member.id)
    owners.set(member.id, owner.id)
    candidates.push({ owner, member, edge, value })
  }
  for (const id of standalone) owners.delete(id)
  for (const { owner, member, edge, value } of candidates) {
    if (!owners.has(member.id)) continue
    const items = groups.get(owner.id) ?? []
    const card = options.cardinalities && !value ? multiplicity(edge) : ""
    const text = (value ? "" : "Part · ") + member.label + (card ? ` [${card}]` : "")
    if (!items.some(row => row.iri === member.iri && row.text === text && row.provenance === edge.inheritedFrom))
      items.push({
        text,
        iri: member.iri,
        provenance: edge.inheritedFrom,
        ...(member.definition ? { definition: member.definition } : {}),
        ...(edge.inheritedFrom ? { provenanceLabel: labels.get(edge.inheritedFrom) } : {}),
      })
    groups.set(owner.id, items)
  }
  return { groups, owners }
}

export function presentDiagram(
  graph: DiagramResponse, hidden: ReadonlySet<string>, unfolded: ReadonlySet<string>, options: ViewOptions,
  expanded: ReadonlySet<string>, allRows: ReadonlySet<string> = new Set(),
): { nodes: CanvasNode[]; edges: CanvasEdge[]; shownIds: ReadonlySet<string> } {
  const visible = applyHiddenNodes(graph, hidden, options)
  const labels = new Map(graph.nodes.flatMap(n => [[n.id, n.label], [n.iri, n.label]]))
  const { groups, owners } = inlineMembers(visible, expanded, options, labels)
  const folded = (id: string) => {
    const owner = owners.get(id)
    return owner !== undefined && !unfolded.has(owner)
  }
  const nodes = visible.nodes.filter(node => !folded(node.id)).map(node => {
    const grouped = groups.get(node.id)
    const open = unfolded.has(node.id)
    const attributes = options.compact ? (node.attributes ?? []).map(a => attributeRow(a, options, labels)) : []
    const rows = grouped && !open ? [...grouped, ...attributes] : attributes
    const foldLabel = grouped ? open ? "Fold members" : "Show as nodes" : undefined
    return graphNode(node, rows, foldLabel, allRows.has(node.id))
  })
  // The line may show the inverse, so the tooltip quotes what the ontology says.
  const statement = (e: DiagramEdge) => [labels.get(e.source), edgeLabel(e), labels.get(e.target)].join(" → ")
    + (e.inheritedFrom ? ` (inherited from ${labels.get(e.inheritedFrom) ?? e.inheritedFrom})` : "")
  const cardinality = (e: DiagramEdge | undefined) => {
    const card = e && options.cardinalities ? multiplicity(e) : ""
    return card ? `[${card}]` : undefined
  }
  const shown = visible.edges.filter(e => !folded(e.source) && !folded(e.target))
  const edges = pairInverses(shown).map(({ edge, opposite }): CanvasEdge => ({
    ...edge, label: edgeLabel(edge), cardinalityLabel: cardinality(edge), sourceCardinalityLabel: cardinality(opposite),
    ...(opposite ? { inverse: { property: opposite.property, label: edgeLabel(opposite) } } : {}),
    ...(edge.inverse || opposite ? { tooltip: ["Declared in the ontology:", statement(edge), ...(opposite ? [statement(opposite)] : [])].join("\n") } : {}),
  }))
  for (const e of visible.derivedEdges) {
    edges.push({ ...e, ...indirectLabel(e), kind: "derived" })
  }
  return { nodes: withSpaceForLinks(nodes, edges), edges, shownIds: new Set(visible.nodes.map(n => n.id)) }
}
