import { OVERVIEW_METHODS, isOverviewMethod, type OverviewMethod } from "@acme/shared"
import { keyRelationships, type CanvasEdge, type CanvasNode } from "@/lib/diagram-presentation"

export const overviewMethods: Record<OverviewMethod, { label: string; description: string }> = {
  pitch: { label: "Elevator pitch", description: "Selects concepts from different parts of the ontology and shows the paths that connect them." },
  pagerank: { label: "PageRank", description: "Ranks classes by the influence of their neighbors. Domain relationships carry more weight than subclass links." },
  hubs: { label: "Hubs & hierarchy", description: "Ranks classes by their relationship count and proximity to a hierarchy root." },
}

export function OverviewMethodPicker({ method, onChange }: { method: OverviewMethod; onChange(method: OverviewMethod): void }) {
  return <label className="flex items-center gap-1.5 text-xs">
    <span className="text-muted-foreground">Method</span>
    <select aria-label="Overview method" value={method} className="max-w-40 rounded border bg-background px-2 py-1.5"
      onChange={event => { if (isOverviewMethod(event.target.value)) onChange(event.target.value) }}>
      {OVERVIEW_METHODS.map(key => <option key={key} value={key}>{overviewMethods[key].label}</option>)}
    </select>
  </label>
}

export function OverviewHighlights({ nodes, edges, select }: {
  nodes: CanvasNode[]; edges: CanvasEdge[]; select(iri: string): void
}) {
  const examples = keyRelationships(nodes, edges)
  if (!examples.length) return null
  const concept = (node: CanvasNode) => <button type="button" className="font-medium hover:underline"
    title={node.iri} onClick={() => select(node.iri)}>{node.label}</button>
  return <details open className="border-b bg-card px-3 py-1.5 text-xs">
    <summary className="w-fit cursor-pointer font-medium">Key relationships</summary>
    <ul className="mt-1 max-h-36 space-y-0.5 overflow-y-auto [overflow-wrap:anywhere]">
      {examples.map(({ edge, source, target }) => <li key={edge.id}>
        {concept(source)} <span className="text-muted-foreground">— {edge.label} →</span> {concept(target)}
      </li>)}
    </ul>
  </details>
}
