import type { DiagramAttribute, DiagramEdge, DiagramNode, DiagramResponse } from "@acme/shared"
import { applyHiddenNodes, edgeLabel } from "./diagram-hide"
import type { LayoutNode } from "./diagram-layout"
import { partDirection } from "./relationship-preferences"

export type ViewOptions = { cardinalities: boolean; uml: boolean }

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
  stereotype?: string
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

function attributeRow(a: DiagramAttribute, options: ViewOptions): Member {
  const count = options.cardinalities ? multiplicity(a) : ""
  return { text: a.label + (a.value ? `: ${a.value}` : "") + (count ? ` [${count}]` : ""),
    iri: a.targetIri, provenance: a.inheritedFrom }
}

function graphNode(node: DiagramNode, attributes: Member[], open: boolean): CanvasNode {
  // Keep the label prominent. When a superclass is absent, give its fields
  // an inline preview. The disclosure exposes the full set of declarations.
  const preview = attributes.filter(row => row.provenance).slice(0, 2)
  const rows = open ? attributes : preview
  const extra = attributes.length - preview.length
  const foldLabel = extra === 0 ? undefined : open ? "Show fewer" :
    `${preview.length ? "+" : ""}${extra} ${extra === 1 ? "field" : "fields"}`
  const individual = node.kind === "individual"
  const padding = individual ? 34 : 24
  const textWidth = node.label.length * (node.isCenter ? 7.4 : 6.7)
  const titleWidth = Math.min(130, Math.max(30, textWidth))
  const rowWidth = rows.reduce((w, row) => Math.max(w, Math.min(140, row.text.length * 5.9 + 12)), 0)
  const width = Math.ceil(Math.max(titleWidth, rowWidth, foldLabel ? 54 : 0) + padding + 6)
  const lines = Math.min(5, Math.max(1, Math.ceil(textWidth / (width - padding - 4))))
  const titleHeight = lines * 15 + (individual ? 28 : 20)
  return { ...node, rows, foldLabel, width, titleHeight, shape: individual ? "ellipse" : "rectangle",
    height: titleHeight + rows.length * 16 + (foldLabel ? 17 : 0) + 2 }
}

export function presentDiagram(
  graph: DiagramResponse, hidden: ReadonlySet<string>, unfolded: ReadonlySet<string>, options: ViewOptions,
  expanded: ReadonlySet<string>,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const visible = applyHiddenNodes(graph, hidden)
  const byId = new Map(visible.nodes.map(n => [n.id, n]))
  const members = new Map<string, Member[]>()
  const foldedEdges = new Set<string>()
  const foldedNodes = new Set<string>()
  if (options.uml) {
    for (const e of visible.edges) {
      const direction = partDirection(e.property) ?? partDirection(edgeLabel(e))
      if (e.kind !== "instanceOf" && !direction) continue
      const reversed = e.kind === "instanceOf" || direction === "part-to-whole"
      const owner = byId.get(reversed ? e.target : e.source)
      const member = byId.get(reversed ? e.source : e.target)
      if (!owner || !member || owner.kind !== "class" || member.id === owner.id) continue
      const items = members.get(owner.id) ?? []
      const card = options.cardinalities && e.kind !== "instanceOf" ? multiplicity(e) : ""
      const text = (e.kind === "instanceOf" ? "" : "Part · ") + member.label + (card ? ` [${card}]` : "")
      if (!items.some(row => row.iri === member.iri && row.text === text))
        items.push({ text, iri: member.iri, provenance: e.inheritedFrom })
      members.set(owner.id, items)
      if (!unfolded.has(owner.id)) {
        foldedNodes.add(member.id)
        foldedEdges.add(e.id)
      }
    }
  }
  // Shared members with visible relationships keep their own card. A cycle of
  // compositions also needs its owners visible so it can always be unfolded.
  for (const edge of [...visible.edges, ...visible.derivedEdges]) {
    if (!foldedEdges.has(edge.id)) {
      foldedNodes.delete(edge.source)
      foldedNodes.delete(edge.target)
    }
  }
  const nodes: CanvasNode[] = []
  for (const node of visible.nodes) {
    const grouped = members.get(node.id) ?? []
    if (foldedNodes.has(node.id) && !node.isCenter && !expanded.has(node.id) && !grouped.length) continue
    const open = unfolded.has(node.id)
    const attributes = (node.attributes ?? []).map(a => attributeRow(a, options))
    if (!options.uml) {
      nodes.push(graphNode(node, attributes, open))
      continue
    }
    const allRows = open ? attributes : [...grouped, ...attributes]
    const rows = open ? allRows : allRows.slice(0, 4)
    const stereotype = node.enumeration ? "«enumeration»" : node.classifier ? "«classifier»" : node.kind === "individual" ? "«individual»" : "«class»"
    const foldLabel = grouped.length
      ? open ? "Fold members" : `Unfold ${grouped.length} member${grouped.length === 1 ? "" : "s"}`
      : attributes.length > 4 ? open ? "Show fewer" : `Show all ${attributes.length} fields` : undefined
    const width = Math.min(256, Math.max(148, (node.label.length * 7.3) + 32,
      ...rows.map(row => Math.min(row.text.length, 32) * 6.4 + 30)))
    const height = 57 + rows.length * 21 + (foldLabel ? 24 : 0)
    nodes.push({ ...node, rows, width, height, titleHeight: 55, stereotype, foldLabel })
  }
  const edges: CanvasEdge[] = visible.edges.filter(e => !foldedEdges.has(e.id)).map(e => {
    const card = options.cardinalities ? multiplicity(e) : ""
    return { ...e, label: edgeLabel(e) + (options.uml && card ? `  [${card}]` : ""),
      cardinalityLabel: !options.uml && card ? `[${card}]` : undefined }
  })
  for (const e of visible.derivedEdges) {
    edges.push({ ...e, label: `${e.properties.join(" → ")} (via ${e.via.join(", ")})`, kind: "derived" })
  }
  return { nodes, edges }
}
