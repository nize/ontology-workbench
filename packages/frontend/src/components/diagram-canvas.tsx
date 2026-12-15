"use client"

import * as React from "react"
import { Crosshair, EyeOff, Focus, GitBranch, Maximize, Minus, Plus, Workflow } from "lucide-react"
import type { SavedDiagram } from "@acme/shared"

import { RevealType } from "./hierarchy-navigation"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "./ui/context-menu"
import { Button } from "@/components/ui/button"
import { layoutDiagram, routeDiagramEdges, type LayoutPreferences, type Point } from "@/lib/diagram-layout"
import { LABEL_LINE_HEIGHT } from "@/lib/diagram-routing"
import { INITIAL_NODE_LIMIT, type CanvasNode, type CanvasEdge } from "@/lib/diagram-presentation"
import { cn } from "@/lib/utils"

type Camera = NonNullable<SavedDiagram["viewport"]>
type Positions = Record<string, Point>
export interface CanvasHandle {
  geometry(): { positions: Positions; viewport: Camera } | null
}

interface Props {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  counts: ReadonlyMap<string, number>
  preferences: LayoutPreferences
  saved?: SavedDiagram
  selected?: string
  onSelect(iri: string): void
  onFocus(iri: string): void
  onExpand(node: CanvasNode, trigger: HTMLButtonElement): void
  onFold(id: string): void
  onMore(id: string): void
  onHide(id: string): void
}

const initialCamera = { x: 0, y: 0, zoom: 1 }

function fitCamera(nodes: CanvasNode[], positions: Positions, container: HTMLDivElement, frameFocus = false): Camera {
  const placed = nodes.filter(n => positions[n.id])
  if (!placed.length) return initialCamera
  const left = Math.min(...placed.map(n => positions[n.id].x))
  const top = Math.min(...placed.map(n => positions[n.id].y))
  const right = Math.max(...placed.map(n => positions[n.id].x + n.width))
  const bottom = Math.max(...placed.map(n => positions[n.id].y + n.height))
  const zoom = Math.max(0.05, Math.min(1.1, (container.clientWidth - 44) / (right - left),
    (container.clientHeight - 80) / (bottom - top)))
  const focus = frameFocus && placed.find(n => n.isCenter)
  const readableZoom = placed.length <= 8 ? 1 : 0.75
  if (focus && placed.length > INITIAL_NODE_LIMIT && zoom < readableZoom) {
    const p = positions[focus.id]
    const cx = (right - left) * readableZoom > container.clientWidth ? p.x + focus.width / 2 : (left + right) / 2
    const cy = (bottom - top) * readableZoom > container.clientHeight ? p.y + focus.height / 2 : (top + bottom) / 2
    return { zoom: readableZoom, x: container.clientWidth / 2 - cx * readableZoom,
      y: container.clientHeight / 2 - cy * readableZoom }
  }
  return { zoom, x: (container.clientWidth - (left + right) * zoom) / 2,
    y: (container.clientHeight - (top + bottom) * zoom) / 2 - 14 }
}

function scaleAt(view: Camera, point: Point, factor: number): Camera {
  const zoom = Math.min(3, Math.max(0.05, view.zoom * factor))
  const ratio = zoom / view.zoom
  return { zoom, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio }
}

// Preserve existing positions on expansion. Translate the proposed ELK layout
// to the existing neighborhood, then move new cards clear of occupied space.
function placeAdditions(nodes: CanvasNode[], planned: Positions, current: Positions, edges: CanvasEdge[]): Positions {
  const result = { ...current }
  const adjacent = new Map<string, string[]>()
  for (const e of edges) {
    for (const [a, b] of [[e.source, e.target], [e.target, e.source]]) {
      const list = adjacent.get(a) ?? []
      list.push(b)
      adjacent.set(a, list)
    }
  }
  const occupied = nodes.filter(n => current[n.id]).map(n => ({ ...n, ...current[n.id] }))
  for (const node of nodes) {
    if (result[node.id]) continue
    const anchor = adjacent.get(node.id)?.find(id => current[id] && planned[id])
    const offset = anchor ? { x: current[anchor].x - planned[anchor].x, y: current[anchor].y - planned[anchor].y } : { x: 0, y: 0 }
    const p = { x: planned[node.id].x + offset.x, y: planned[node.id].y + offset.y }
    for (;;) {
      const clash = occupied.find(box => p.x < box.x + box.width + 30 && p.x + node.width + 30 > box.x
        && p.y < box.y + box.height + 30 && p.y + node.height + 30 > box.y)
      if (!clash) break
      p.y = clash.y + clash.height + 30
    }
    result[node.id] = p
    occupied.push({ ...node, ...p })
  }
  return result
}

export const DiagramCanvas = React.forwardRef<CanvasHandle, Props>(function DiagramCanvas(
  { nodes, edges, counts, preferences, saved, selected, onSelect, onFocus, onExpand, onFold, onMore, onHide }, ref
) {
  const revealType = React.useContext(RevealType)
  const surface = React.useRef<HTMLDivElement>(null)
  const [positions, setPositions] = React.useState<Positions>(saved?.positions ?? {})
  const latest = React.useRef(positions)
  const [camera, setCamera] = React.useState<Camera>(saved?.viewport ?? initialCamera)
  const autoFit = React.useRef(!saved?.viewport)
  const [revision, rerun] = React.useReducer(n => n + 1, 0)
  const [error, setError] = React.useState(false)
  const last = React.useRef<{ preferences: string; revision: number; sizes: Map<string, string> } | null>(null)
  const gesture = React.useRef<{ pointer: number; id?: string; start: Point; initial: Point; moved: boolean } | null>(null)
  const suppressClick = React.useRef(false)
  const marker = React.useId().replace(/:/g, "")
  const moveNodes = React.useCallback((next: Positions) => { latest.current = next; setPositions(next) }, [])

  React.useEffect(() => {
    let active = true
    const key = JSON.stringify(preferences)
    const previous = last.current
    const sizes = new Map(nodes.map(n => [n.id, `${n.width}x${n.height}`]))
    const full = previous
      ? revision !== previous.revision || key !== previous.preferences || nodes.some(n =>
        previous.sizes.has(n.id) && previous.sizes.get(n.id) !== sizes.get(n.id))
      : false
    const commit = () => {
      last.current = { preferences: key, revision, sizes }
      const container = surface.current
      if (!previous || full || !container) return
      const additions = nodes.filter(node => !previous.sizes.has(node.id))
      if (!additions.length) return
      // Checking a neighbor should bring it into view without
      // moving existing cards or changing a viewport that already fits.
      const placed = latest.current
      setCamera(view => {
        const outside = additions.some(node => {
          const x = view.x + placed[node.id].x * view.zoom
          const y = view.y + placed[node.id].y * view.zoom
          return x < 0 || y < 0 || x + node.width * view.zoom > container.clientWidth ||
            y + node.height * view.zoom > container.clientHeight
        })
        return outside ? fitCamera(nodes, placed, container) : view
      })
    }
    setError(false)
    if (!full && nodes.every(n => latest.current[n.id])) {
      if (!previous && !saved?.viewport && surface.current) setCamera(fitCamera(nodes, latest.current, surface.current, true))
      commit()
      return
    }
    layoutDiagram(nodes, edges, preferences, "graph").then(planned => {
      if (!active || !surface.current) return
      const first = !previous && !Object.keys(latest.current).length
      const placed = full || first ? { ...latest.current, ...planned } : placeAdditions(nodes, planned, latest.current, edges)
      moveNodes(placed)
      if (first || full) {
        autoFit.current = true
        setCamera(fitCamera(nodes, placed, surface.current, true))
      }
      commit()
    }).catch(cause => {
      if (active) { console.error("Diagram layout failed", cause); setError(true) }
    })
    return () => { active = false }
  }, [nodes, edges, preferences, revision, saved, moveNodes])

  React.useImperativeHandle(ref, () => ({
    geometry: () => nodes.every(n => positions[n.id]) ? { positions, viewport: camera } : null,
  }), [nodes, positions, camera])

  // Opening the details panel can halve the canvas width. Keep a fitted
  // diagram in frame, while leaving saved and manually adjusted views alone.
  React.useEffect(() => {
    const target = surface.current!
    let width = target.clientWidth, height = target.clientHeight
    const observer = new ResizeObserver(() => {
      if (target.clientWidth === width && target.clientHeight === height) return
      width = target.clientWidth
      height = target.clientHeight
      if (autoFit.current && width && height) setCamera(fitCamera(nodes, latest.current, target))
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [nodes])

  React.useEffect(() => {
    const target = surface.current
    if (!target) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      autoFit.current = false
      const rect = target.getBoundingClientRect()
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      setCamera(prev => scaleAt(prev, point, Math.exp(-Math.max(-200, Math.min(200, event.deltaY)) * 0.003)))
    }
    target.addEventListener("wheel", wheel, { passive: false })
    return () => target.removeEventListener("wheel", wheel)
  }, [])

  const boxes = React.useMemo(() => nodes.filter(n => positions[n.id]).map(n => ({ ...n, ...positions[n.id] })), [nodes, positions])
  const routes = React.useMemo(() => routeDiagramEdges(boxes, edges.filter(e => positions[e.source] && positions[e.target]),
    preferences, "graph"), [boxes, edges, positions, preferences])
  // Keep the tap targets usable when a small diagram is fitted to a narrow screen.
  const badgeScale = nodes.length <= INITIAL_NODE_LIMIT ? Math.min(1.5, Math.max(1, 1 / camera.zoom)) : 1

  function start(event: React.PointerEvent, id?: string) {
    if (event.button !== 0 || !event.isPrimary) return
    event.stopPropagation()
    const target = event.target as Element
    target.setPointerCapture(event.pointerId)
    suppressClick.current = false
    gesture.current = { pointer: event.pointerId, id, start: { x: event.clientX, y: event.clientY },
      initial: id ? positions[id] : camera, moved: false }
  }
  function move(event: React.PointerEvent) {
    const drag = gesture.current
    if (!drag || drag.pointer !== event.pointerId) return
    const dx = event.clientX - drag.start.x, dy = event.clientY - drag.start.y
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    drag.moved = true
    autoFit.current = false
    if (drag.id) moveNodes({ ...latest.current, [drag.id]: { x: drag.initial.x + dx / camera.zoom, y: drag.initial.y + dy / camera.zoom } })
    else setCamera(view => ({ ...view, x: drag.initial.x + dx, y: drag.initial.y + dy }))
  }
  function end() {
    suppressClick.current = gesture.current?.moved ?? false
    gesture.current = null
  }
  function zoom(factor: number) {
    if (surface.current) {
      autoFit.current = false
      const p = { x: surface.current.clientWidth / 2, y: surface.current.clientHeight / 2 }
      setCamera(prev => scaleAt(prev, p, factor))
    }
  }
  return <div ref={surface} aria-label="Diagram canvas" className="diagram-surface diagram-graph relative min-h-0 flex-1 touch-none overflow-hidden"
    onPointerDown={e => start(e)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
    onClickCapture={e => { if (suppressClick.current) { e.stopPropagation(); suppressClick.current = false } }}>
    <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})` }}>
      <svg width="1" height="1" className="pointer-events-none absolute overflow-visible" aria-hidden="true">
        <defs>
          {["relation", "subClassOf", "instanceOf", "assertion", "derived"].map(kind => {
            const hollow = kind === "subClassOf" || kind === "instanceOf"
            return <marker key={kind} id={marker + kind} className={cn("diagram-edge", kind)} viewBox="0 0 10 10"
              refX="9" refY="5" markerWidth={hollow ? 11 : 8} markerHeight={hollow ? 11 : 8} orient="auto" markerUnits="userSpaceOnUse">
              <path d="M1 1 L9 5 L1 9 Z" style={{ strokeDasharray: "none" }} stroke="currentColor"
                fill={hollow ? "var(--diagram-arrow-background, hsl(var(--card)))" : "currentColor"} />
            </marker>
          })}
        </defs>
        {edges.map(edge => {
          const route = routes[edge.id]
          if (!route) return null
          const arrow = ["subClassOf", "instanceOf", "assertion", "derived"].includes(edge.kind) ? edge.kind : "relation"
          return <g key={edge.id} className={cn("diagram-edge", edge.kind, edge.inheritedFrom && "inherited")}>
            <path d={route.path} fill="none" stroke="currentColor" strokeWidth="1.5"
              markerEnd={`url(#${marker}${arrow})`} />
          </g>
        })}
        {edges.map(edge => {
          const route = routes[edge.id]
          return route && <g key={edge.id} textAnchor="middle" dominantBaseline="central"
            className={cn("diagram-edge-label", edge.kind, edge.inheritedFrom && "italic", edge.tooltip && "pointer-events-auto")}>
            <title>{edge.inheritedFrom ? `Inherited from ${edge.inheritedFrom}` : edge.tooltip ?? edge.label}</title>
            <text x={route.label.x} y={route.label.y}>{edge.labelLines
              ? edge.labelLines.map((line, i, lines) => <tspan key={i} x={route.label.x}
                y={route.label.y + (i - (lines.length - 1) / 2) * LABEL_LINE_HEIGHT}>{line}</tspan>)
              : edge.label}</text>
            {route.cardinality && <text x={route.cardinality.x} y={route.cardinality.y}>{edge.cardinalityLabel}</text>}
          </g>
        })}
      </svg>
      {boxes.map(node => {
        const count = counts.get(node.id) ?? 0
        const hint = `Explore ${count} more neighbor${count === 1 ? "" : "s"} of ${node.label}`
        const card = <div data-node-iri={node.iri} key={node.id} className={cn("diagram-card group absolute rounded-md border bg-card text-card-foreground shadow-sm",
        node.kind === "individual" && "diagram-individual", node.isCenter && "diagram-focus", selected === node.iri && "diagram-selected")}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }} onPointerDown={e => e.stopPropagation()}>
        <button type="button" className="diagram-node-title flex w-full cursor-grab flex-col items-center justify-center truncate px-3 text-sm font-medium active:cursor-grabbing"
          style={{ height: node.titleHeight }} title={`${node.label}\n${node.iri}`} aria-label={`Select ${node.label}`}
          aria-pressed={selected === node.iri} onPointerDown={e => start(e, node.id)} onClick={() => onSelect(node.iri)}>
          <span className="flex max-w-full items-center gap-1">
            {node.isCenter && <Crosshair aria-label="Focus" className="sr-only" />}
            <span className="diagram-node-label truncate">{node.label}</span>
          </span>
        </button>
        {node.rows.map((row, i) => <button key={i} type="button" disabled={!row.iri && !row.provenance}
          onClick={() => onSelect((row.iri ?? row.provenance)!)}
          title={row.text + (row.provenance ? ` · Inherited from ${row.provenance}` : "")}
          className={cn("diagram-field block h-[21px] w-full truncate border-t px-2.5 text-left text-xs enabled:hover:bg-muted",
            row.iri && selected === row.iri && "bg-sky-200 dark:bg-sky-800",
            row.provenance && "italic text-muted-foreground")}>
          {row.provenance && <span aria-label="Inherited">↳ </span>}{row.text}
        </button>)}
        {node.moreLabel && <button className="diagram-fold block w-full text-sky-700 hover:bg-muted dark:text-sky-300"
          onClick={() => onMore(node.id)}>{node.moreLabel}</button>}
        {node.foldLabel && <button className="diagram-fold block h-6 w-full border-t text-xs text-sky-700 hover:bg-muted dark:text-sky-300"
          onClick={() => onFold(node.id)}>{node.foldLabel}</button>}
        {count > 0 && <button type="button" className="diagram-neighbor-count" aria-haspopup="dialog"
          style={{ transform: `scale(${badgeScale})` }}
          title={hint} aria-label={hint} onClick={e => onExpand(node, e.currentTarget)}>
          <Plus aria-hidden="true" size={14} strokeWidth={2.5} />
          <span>+{count}</span>
        </button>}
        <div className={cn("diagram-node-actions absolute -top-7 hidden h-7 items-end pb-0.5 group-hover:flex group-focus-within:flex", count ? "right-5" : "right-0")}>
          <div className="flex rounded border bg-background shadow-sm">
            <NodeAction label="Add neighbors" onClick={e => onExpand(node, e.currentTarget)}><GitBranch /></NodeAction>
            <NodeAction label="Focus diagram here" disabled={node.isCenter} onClick={() => onFocus(node.iri)}><Focus /></NodeAction>
            <NodeAction label="Hide node" disabled={node.isCenter} onClick={() => onHide(node.id)}><EyeOff /></NodeAction>
          </div>
        </div>
      </div>
        return node.kind === "class" && revealType ? <ContextMenu key={node.id}>
          <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
          <ContextMenuContent><ContextMenuItem onSelect={() => { onSelect(node.iri); revealType(node.iri) }}>
            Show in type hierarchy
          </ContextMenuItem></ContextMenuContent>
        </ContextMenu> : card
      })}
    </div>
    {nodes.length > 0 && !boxes.length && !error && <div role="status" className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">Arranging diagram…</div>}
    {!nodes.length && <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">No classes to display.</div>}
    {error && <div role="alert" className="absolute left-3 top-3 rounded border bg-background p-2 text-sm">Diagram layout failed. <button className="underline" onClick={rerun}>Retry</button></div>}
    <div className="absolute bottom-3 right-3 flex items-center rounded-md border bg-background/95 p-1 shadow-sm" onPointerDown={e => e.stopPropagation()}>
      <NodeAction label="Arrange diagram" onClick={rerun}><Workflow /></NodeAction>
      <NodeAction label="Fit diagram" onClick={() => {
        autoFit.current = true
        if (surface.current) setCamera(fitCamera(nodes, positions, surface.current))
      }}><Maximize /></NodeAction>
      <NodeAction label="Zoom out" onClick={() => zoom(1 / 1.25)}><Minus /></NodeAction>
      <NodeAction label="Zoom in" onClick={() => zoom(1.25)}><Plus /></NodeAction>
    </div>
  </div>
})

function NodeAction({ label, onClick, disabled, children }: { label: string; onClick: React.MouseEventHandler<HTMLButtonElement>; disabled?: boolean; children: React.ReactNode }) {
  return <Button type="button" variant="ghost" size="icon" className="h-6 w-7 rounded-sm [&_svg]:h-3.5 [&_svg]:w-3.5"
    aria-label={label} title={label} onClick={onClick} disabled={disabled}>{children}</Button>
}
