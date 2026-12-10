import { OVERVIEW_SIZES, isOverviewSize, type OverviewSize, type OverviewMethod } from "@acme/shared"
import { keyRelationships, type CanvasEdge, type CanvasNode } from "@/lib/diagram-presentation"

export const overviewMethodLabels: Record<OverviewMethod, string> = {
  pitch: "Elevator pitch",
  pagerank: "PageRank",
  hubs: "Hubs & hierarchy",
}

export function OverviewSizePicker({ size, onChange }: { size: OverviewSize; onChange(size: OverviewSize): void }) {
  return <label title="Maximum number of classes" className="flex items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">Size</span>
      <select aria-label="Size" className="rounded border bg-background px-2 py-1.5" value={size}
        onChange={event => { if (isOverviewSize(event.target.value)) onChange(event.target.value) }}>
        {OVERVIEW_SIZES.map(value => <option key={value} value={value}>{value}</option>)}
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
  return <details className="border-b bg-card px-3 py-1.5 text-xs">
    <summary className="w-fit cursor-pointer font-medium">Key relationships</summary>
    <ul className="mt-1 max-h-36 space-y-0.5 overflow-y-auto [overflow-wrap:anywhere]">
      {examples.map(({ edge, source, target }) => <li key={edge.id}>
        {concept(source)} <span className="text-muted-foreground">— {edge.label} →</span> {concept(target)}
      </li>)}
    </ul>
  </details>
}
