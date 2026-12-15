import type { DiagramAttribute, DiagramEdge, DiagramNode, DiagramResponse } from "@acme/shared"
import { applyHiddenNodes, edgeLabel } from "./diagram-hide"
import type { LayoutNode } from "./diagram-layout"
import { partDirection } from "./relationship-preferences"

export type ViewOptions = { cardinalities: boolean; compact: boolean }

export function mergeNeighborhood(graph: DiagramResponse, addition: DiagramResponse): DiagramResponse {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  for (const n of addition.nodes) {
    nodes.set(n.id, { ...nodes.get(n.id), ...n, isCenter: n.iri === graph.center })
  }
  const edges = new Map([...graph.edges, ...addition.edges].map(e => [e.id, e]))
  return { ...graph, nodes: [...nodes.values()], edges: [...edges.values()], truncated: graph.truncated || addition.truncated }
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
}

export interface CanvasNode extends DiagramNode, LayoutNode {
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
  cardinalityLabel?: string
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

function attributeRow(a: DiagramAttribute, options: ViewOptions): Member {
  const count = options.cardinalities ? multiplicity(a) : ""
  return { text: a.label + (a.value ? `: ${a.value}` : "") + (count ? ` [${count}]` : ""),
    iri: a.targetIri, provenance: a.inheritedFrom }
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
  return { ...node, rows, foldLabel, moreLabel, width, titleHeight, shape: individual ? "ellipse" : "rectangle",
    height: titleHeight + rows.length * 16 + (Number(!!foldLabel) + Number(!!moreLabel)) * 17 + 2 }
}

// Move only leaves into their owner. A shared node, a nested whole or a node
// on a path through a hidden entity must keep its own visible connections.
function inlineMembers(visible: ReturnType<typeof applyHiddenNodes>, expanded: ReadonlySet<string>, options: ViewOptions) {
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
      items.push({ text, iri: member.iri, provenance: edge.inheritedFrom })
    groups.set(owner.id, items)
  }
  return { groups, owners }
}

export function presentDiagram(
  graph: DiagramResponse, hidden: ReadonlySet<string>, unfolded: ReadonlySet<string>, options: ViewOptions,
  expanded: ReadonlySet<string>, allRows: ReadonlySet<string> = new Set(),
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const visible = applyHiddenNodes(graph, hidden)
  const { groups, owners } = inlineMembers(visible, expanded, options)
  const folded = (id: string) => {
    const owner = owners.get(id)
    return owner !== undefined && !unfolded.has(owner)
  }
  const nodes = visible.nodes.filter(node => !folded(node.id)).map(node => {
    const grouped = groups.get(node.id)
    const open = unfolded.has(node.id)
    const attributes = options.compact ? (node.attributes ?? []).map(a => attributeRow(a, options)) : []
    const rows = grouped && !open ? [...grouped, ...attributes] : attributes
    const foldLabel = grouped ? open ? "Fold members" : "Show as nodes" : undefined
    return graphNode(node, rows, foldLabel, allRows.has(node.id))
  })
  const edges: CanvasEdge[] = visible.edges.filter(e => !folded(e.source) && !folded(e.target)).map(e => {
    const card = options.cardinalities ? multiplicity(e) : ""
    return { ...e, label: edgeLabel(e), cardinalityLabel: card ? `[${card}]` : undefined }
  })
  for (const e of visible.derivedEdges) {
    edges.push({ ...e, label: `${e.properties.join(" → ")} (via ${e.via.join(", ")})`, kind: "derived" })
  }
  return { nodes, edges }
}
