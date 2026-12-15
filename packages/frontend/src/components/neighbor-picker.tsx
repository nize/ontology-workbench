"use client"

import * as React from "react"
import { EyeOff, Search, X } from "lucide-react"
import type { DiagramNode, DiagramResponse } from "@acme/shared"
import { useDiagram } from "@/hooks/use-diagram"
import { applyHiddenNodes, type RelationshipFilters } from "@/lib/diagram-hide"
import { INITIAL_NODE_LIMIT, neighborCandidates } from "@/lib/diagram-presentation"
import type { OntologyScope } from "@/lib/ontology-scope"

export interface NodeControls {
  scope: OntologyScope
  graph: DiagramResponse
  hidden: ReadonlySet<string>
  shownIds: ReadonlySet<string>
  filters: RelationshipFilters
  hide(id: string): void
  show(ids: Set<string>, source?: DiagramNode, addition?: DiagramResponse): void
}

interface PickerProps extends NodeControls {
  node?: DiagramNode
  omitted: number
  trigger: HTMLButtonElement
  close(): void
}

export function NeighborPicker({ node, trigger, close, omitted, ...controls }: PickerProps) {
  const title = node ? `Neighbors of ${node.label}` : "Diagram nodes"
  const panel = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const el = panel.current!
    const anchor = trigger.getBoundingClientRect()
    el.showPopover()
    const position = () => {
      el.style.left = Math.max(8, Math.min(anchor.left, window.innerWidth - el.offsetWidth - 8)) + "px"
      const below = anchor.bottom + 6
      const top = below + el.offsetHeight <= window.innerHeight - 8 ? below : anchor.top - el.offsetHeight - 6
      el.style.top = Math.max(8, top) + "px"
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(el)
    window.addEventListener("resize", position)
    el.focus()
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", position)
    }
  }, [trigger])

  return <div ref={panel} popover="auto" role="dialog" aria-label={title} tabIndex={-1}
    onToggle={event => { if (event.newState === "closed") close() }}
    className="fixed inset-auto m-0 max-h-[calc(100dvh-1rem)] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-md border bg-background text-foreground shadow-lg outline-none">
    <div className="flex items-center justify-between gap-2 border-b px-3 py-2 text-sm">
      <h2 className="line-clamp-2 break-words font-medium" title={title}>{title}</h2>
      <button aria-label={node ? "Close neighbors" : "Close diagram nodes"} className="rounded p-1 hover:bg-muted" onClick={() => panel.current?.hidePopover()}><X size={15} /></button>
    </div>
    {node ? <Neighbors node={node} {...controls} /> : <DiagramNodes omitted={omitted} {...controls} />}
  </div>
}

function Neighbors({ node, ...controls }: NodeControls & { node: DiagramNode }) {
  const { graph, scope, shownIds, filters, show } = controls
  const query = useDiagram(node.iri, 1, scope)
  const addition = query.data
  const existing = new Map(graph.nodes.map(n => [n.id, n]))
  // Include known neighbors even when the new one-step response hits a limit.
  const neighbors = new Map<string, DiagramNode>()
  for (const edge of graph.edges) {
    const other = edge.source === node.id ? edge.target : edge.target === node.id ? edge.source : undefined
    const neighbor = other && existing.get(other)
    if (neighbor && neighbor.id !== node.id) neighbors.set(neighbor.id, neighbor)
  }
  for (const neighbor of addition?.nodes ?? []) {
    if (neighbor.id !== node.id) neighbors.set(neighbor.id, existing.get(neighbor.id) ?? neighbor)
  }
  const total = neighbors.size
  if (filters.showInherited === false) {
    const direct = neighborCandidates(graph, false).get(node.id)
    const more = addition && neighborCandidates(addition, false).get(node.id)
    for (const id of neighbors.keys()) {
      if (!shownIds.has(id) && !direct?.has(id) && !more?.has(id)) neighbors.delete(id)
    }
  }
  return <NodeList items={[...neighbors.values()]} controls={controls} partial={addition?.truncated}
    reveal={ids => show(ids, node, addition)} canShowAll={!!addition && neighbors.size > 0}>
    {query.isPending && <p role="status" className="p-2">Loading neighbors…</p>}
    {query.isError && <p role="alert" className="p-2">Could not load neighbors. <button className="underline" onClick={() => query.refetch()}>Retry</button></p>}
    {addition && !total && <p className="p-2">No neighbors found.</p>}
    {total > neighbors.size && <p className="p-2 text-muted-foreground">Hidden by view filters · {total - neighbors.size}</p>}
    {addition?.truncated && <p className="p-2 text-muted-foreground">Only part of this neighborhood is available.</p>}
  </NodeList>
}

function DiagramNodes({ omitted, ...controls }: NodeControls & { omitted: number }) {
  const { graph, shownIds, hidden, show, filters } = controls
  const filtered = new Set<string>()
  if (filters.showInherited === false || filters.showIndirect === false) {
    const restored = new Set(applyHiddenNodes(graph, new Set(), filters).nodes.map(n => n.id))
    for (const { id } of graph.nodes) {
      if (!shownIds.has(id) && (!hidden.has(id) || !restored.has(id))) filtered.add(id)
    }
  }
  return <NodeList items={graph.nodes} controls={controls} reveal={ids => show(ids)} filtered={filtered}
    canShowAll={[...hidden].some(id => !filtered.has(id))} limited={omitted > 0} partial={!!graph.center && graph.truncated} />
}

function NodeList({ items, controls, canShowAll, limited, partial, filtered, reveal, children }: React.PropsWithChildren<{
  items: DiagramNode[]
  controls: NodeControls
  canShowAll: boolean
  limited?: boolean
  partial?: boolean
  filtered?: ReadonlySet<string>
  reveal(ids: Set<string>): void
}>) {
  const { shownIds, hide } = controls
  // Put new options first without reordering the list under the pointer as the user checks them.
  const [initiallyShown] = React.useState(shownIds)
  const [term, setTerm] = React.useState("")
  const [onlyHidden, setOnlyHidden] = React.useState(false)
  const shown = items.filter(n => shownIds.has(n.id)).length
  const needle = term.trim().toLocaleLowerCase()
  const matches = items.filter(n => (!onlyHidden || !shownIds.has(n.id)) && n.label.toLocaleLowerCase().includes(needle))
    .sort((a, b) => Number(initiallyShown.has(a.id)) - Number(initiallyShown.has(b.id)) || a.label.localeCompare(b.label))
  return <>
    {filtered?.size ? <p className="mx-3 mt-2 text-[11px] text-muted-foreground">{filtered.size} hidden by View filters.</p>
      : limited && <p className="mx-3 mt-2 text-[11px] text-muted-foreground">One-step views start with up to {INITIAL_NODE_LIMIT} nodes.</p>}
    {items.length > 8 && <div className="flex items-center gap-1 border-b p-2">
      <label className="relative min-w-0 flex-1">
        <Search size={14} className="absolute left-2 top-2 text-muted-foreground" />
        <input type="search" aria-label="Filter diagram nodes" placeholder="Filter nodes" value={term}
          className="h-[30px] w-full rounded-md border bg-background pl-7 pr-1 text-xs" onChange={e => setTerm(e.target.value)} />
      </label>
      <button aria-pressed={onlyHidden} title="Show only unchecked nodes" aria-label="Show only unchecked nodes"
        className="flex h-[30px] items-center gap-1 rounded-md border px-2 text-xs text-muted-foreground hover:bg-muted aria-pressed:bg-secondary aria-pressed:text-foreground"
        onClick={() => setOnlyHidden(!onlyHidden)}><EyeOff size={14} />{items.length - shown}</button>
    </div>}
    <div className="max-h-[min(19rem,50dvh)] overflow-y-auto overscroll-contain p-1 text-xs">
      {matches.map(item => <label key={item.id} title={item.iri} className="flex items-center gap-2 rounded px-2 py-2 hover:bg-muted">
        <input type="checkbox" aria-label={item.label} checked={shownIds.has(item.id)} disabled={item.isCenter || filtered?.has(item.id)}
          onChange={e => e.target.checked ? reveal(new Set([item.id])) : hide(item.id)} />
        <span className="min-w-0 flex-1 break-words">{item.label}</span>
        {item.isCenter && <span className="text-muted-foreground">Focus</span>}
        {filtered?.has(item.id) && <span className="text-muted-foreground" title="Hidden by the View filters">Filtered</span>}
      </label>)}
      {!!items.length && !matches.length && <p className="p-2 text-muted-foreground">{onlyHidden && shown === items.length ? "All nodes are shown." : "No matching nodes."}</p>}
      {children}
    </div>
    {!!items.length && <div className="flex flex-wrap items-center justify-between gap-1 border-t px-3 py-2 text-xs">
      <span role="status" className="text-muted-foreground">{shown} of {items.length}{partial && " loaded nodes"} shown</span>
      {canShowAll && <button className="font-medium text-sky-700 hover:underline dark:text-sky-300"
        onClick={() => { reveal(new Set(items.map(n => n.id).filter(id => !filtered?.has(id)))); setOnlyHidden(false) }}>Show all</button>}
    </div>}
  </>
}
