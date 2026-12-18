"use client"

import * as React from "react"
import * as Tooltip from "@radix-ui/react-tooltip"
import { Crosshair, EyeOff, Focus, Maximize, Minus, Plus, Workflow } from "lucide-react"
import type { SavedDiagram } from "@acme/shared"

import { RevealType } from "./hierarchy-navigation"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "./ui/context-menu"
import { Button } from "@/components/ui/button"
import { cardsAt, extendLayout, layoutDiagram, routeDiagramEdges, type LayoutPreferences, type Point, type Positions, type Size } from "@/lib/diagram-layout"
import { LABEL_LINE_HEIGHT } from "@/lib/diagram-routing"
import { INITIAL_NODE_LIMIT, type CanvasNode, type CanvasEdge, type ViewOptions } from "@/lib/diagram-presentation"
import { cn } from "@/lib/utils"

type Camera = NonNullable<SavedDiagram["viewport"]>
export interface CanvasHandle {
  geometry(): { positions: Positions; viewport: Camera } | null
}

interface Props {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  counts: ReadonlyMap<string, number>
  options: ViewOptions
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

/** All cards, and the areas that they and the links cover. Lines and labels can reach beyond the outermost cards. */
function draw(nodes: CanvasNode[], edges: CanvasEdge[], positions: Positions, preferences: LayoutPreferences) {
  const cards = cardsAt(nodes, edges, positions), routes = routeDiagramEdges(cards, edges, preferences)
  return { cards, areas: [...cards, ...Object.values(routes).map(r => r.area)] }
}

function fitCamera({ cards, areas }: ReturnType<typeof draw>, container: HTMLDivElement, frameFocus = false): Camera {
  if (!cards.length) return initialCamera
  const left = Math.min(...areas.map(a => a.x))
  const top = Math.min(...areas.map(a => a.y))
  const right = Math.max(...areas.map(a => a.x + a.width))
  const bottom = Math.max(...areas.map(a => a.y + a.height))
  const zoom = Math.max(0.05, Math.min(1.1, (container.clientWidth - 44) / (right - left),
    (container.clientHeight - 80) / (bottom - top)))
  const focus = frameFocus && cards.find(c => c.isCenter)
  const readableZoom = cards.length <= 8 ? 1 : 0.75
  if (focus && cards.length > INITIAL_NODE_LIMIT && zoom < readableZoom) {
    const cx = (right - left) * readableZoom > container.clientWidth ? focus.x + focus.width / 2 : (left + right) / 2
    const cy = (bottom - top) * readableZoom > container.clientHeight ? focus.y + focus.height / 2 : (top + bottom) / 2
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

export const DiagramCanvas = React.forwardRef<CanvasHandle, Props>(function DiagramCanvas(
  { nodes, edges, counts, options, preferences, saved, selected, onSelect, onFocus, onExpand, onFold, onMore, onHide }, ref
) {
  const revealType = React.useContext(RevealType)
  const surface = React.useRef<HTMLDivElement>(null)
  const [positions, setPositions] = React.useState<Positions>(saved?.positions ?? {})
  const latest = React.useRef(positions)
  const [camera, setCamera] = React.useState<Camera>(saved?.viewport ?? initialCamera)
  const autoFit = React.useRef(!saved?.viewport)
  const [revision, rerun] = React.useReducer(n => n + 1, 0)
  const [error, setError] = React.useState(false)
  const [arranging, setArranging] = React.useState(false)
  const last = React.useRef<{ nodes: CanvasNode[]; edges: CanvasEdge[]; options: ViewOptions; preferences: string; revision: number } | null>(null)
  // Whether cards have been placed by hand, now or before the diagram was saved.
  const arranged = React.useRef(!!saved)
  const gesture = React.useRef<{ pointer: number; id?: string; start: Point; initial: Point; moved: boolean } | null>(null)
  const suppressClick = React.useRef(false)
  const marker = React.useId().replace(/:/g, "")
  const moveNodes = React.useCallback((next: Positions) => { latest.current = next; setPositions(next) }, [])

  React.useEffect(() => {
    let active = true
    const key = JSON.stringify(preferences)
    const previous = last.current
    const before = new Map(previous?.nodes.map(n => [n.id, n]))
    const resized = nodes.some(n => {
      const old = before.get(n.id)
      return old && (old.width !== n.width || old.contentHeight !== n.contentHeight)
    })
    const first = !previous && !Object.keys(latest.current).length
    // Start over only when asked to, or when a view option changes the cards of a diagram that nobody has arranged yet.
    const full = first || (!!previous && (revision !== previous.revision || key !== previous.preferences ||
      (resized && options !== previous.options && !arranged.current)))
    setError(false)
    setArranging(full)
    const canvas = surface.current?.clientWidth ? { width: surface.current.clientWidth, height: surface.current.clientHeight } : undefined
    const layout = full ? layoutDiagram(nodes, edges, preferences, canvas)
      : extendLayout(nodes, edges, preferences, latest.current, previous?.nodes, canvas)
    layout.then(changes => {
      const container = surface.current
      if (!active || !container) return
      last.current = { nodes, edges, options, preferences: key, revision }
      const former = draw(previous?.nodes ?? [], previous?.edges ?? [], latest.current, preferences)
      if (Object.keys(changes).length) moveNodes({ ...latest.current, ...changes })
      const current = draw(nodes, edges, latest.current, preferences)
      if (full) {
        arranged.current = false
        autoFit.current = true
        setCamera(fitCamera(current, container, true))
      } else if (!previous) {
        if (!saved?.viewport) setCamera(fitCamera(current, container, true))
      } else {
        // Bring new cards into view, and everything else if it was before. Keep a viewport that already shows them.
        setCamera(view => {
          const isOutside = ({ x, y, width, height }: Point & Size) => view.x + x * view.zoom < 0 || view.y + y * view.zoom < 0 ||
            view.x + (x + width) * view.zoom > container.clientWidth || view.y + (y + height) * view.zoom > container.clientHeight
          const needed = former.areas.some(isOutside) ? current.cards.filter(c => !before.has(c.id)) : current.areas
          return needed.some(isOutside) ? fitCamera(current, container) : view
        })
      }
    }).catch(cause => {
      if (active) { console.error("Diagram layout failed", cause); setError(true) }
    }).finally(() => { if (active) setArranging(false) })
    return () => { active = false }
  }, [nodes, edges, options, preferences, revision, saved, moveNodes])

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
      if (autoFit.current && width && height) setCamera(fitCamera(draw(nodes, edges, latest.current, preferences), target))
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [nodes, edges, preferences])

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

  const boxes = React.useMemo(() => cardsAt(nodes, edges, positions), [nodes, edges, positions])
  const routes = React.useMemo(() => routeDiagramEdges(boxes, edges, preferences), [boxes, edges, preferences])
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
    if (drag.id) {
      arranged.current = true
      moveNodes({ ...latest.current, [drag.id]: { x: drag.initial.x + dx / camera.zoom, y: drag.initial.y + dy / camera.zoom } })
    } else setCamera(view => ({ ...view, x: drag.initial.x + dx, y: drag.initial.y + dy }))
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
  return <Tooltip.Provider delayDuration={350} skipDelayDuration={200}><div ref={surface} aria-label="Diagram canvas" className="diagram-surface diagram-graph relative min-h-0 flex-1 touch-none overflow-hidden"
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
            <title>{edge.tooltip ?? (edge.inheritedFrom ? `Inherited from ${edge.inheritedFrom}` : edge.label)}</title>
            <text x={route.label.x} y={route.label.y}>{edge.labelLines
              ? edge.labelLines.map((line, i, lines) => <tspan key={i} x={route.label.x}
                y={route.label.y + (i - (lines.length - 1) / 2) * LABEL_LINE_HEIGHT}>{line}</tspan>)
              : route.text}</text>
            {route.cardinality && <text x={route.cardinality.x} y={route.cardinality.y}>{edge.cardinalityLabel}</text>}
            {route.sourceCardinality && <text x={route.sourceCardinality.x} y={route.sourceCardinality.y}>{edge.sourceCardinalityLabel}</text>}
          </g>
        })}
      </svg>
      {boxes.map(node => {
        const count = counts.get(node.id) ?? 0
        const hint = `Explore ${count} more neighbor${count === 1 ? "" : "s"} of ${node.label}`
        const card = <div data-node-iri={node.iri} key={node.id} className={cn("diagram-card group absolute rounded-md border bg-card text-card-foreground shadow-sm",
        node.kind === "individual" && "diagram-individual", node.isCenter && "diagram-focus", selected === node.iri && "diagram-selected")}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }} onPointerDown={e => e.stopPropagation()}>
        <DefinitionTooltip heading={node.label} definition={node.definition} side="bottom">
          <button type="button" className="diagram-node-title flex w-full cursor-grab flex-col items-center justify-center truncate px-3 text-sm font-medium active:cursor-grabbing"
            style={{ height: node.titleHeight + node.height - node.contentHeight }} aria-label={`Select ${node.label}`}
            aria-pressed={selected === node.iri} onPointerDown={e => start(e, node.id)} onClick={() => onSelect(node.iri)}>
            <span className="flex max-w-full items-center gap-1">
              {node.isCenter && <Crosshair aria-label="Focus" className="sr-only" />}
              <span className="diagram-node-label truncate">{node.label}</span>
            </span>
          </button>
        </DefinitionTooltip>
        {node.rows.map((row, i) => {
          const target = row.iri ?? row.provenance
          const meta = row.provenance ? `Inherited from ${row.provenanceLabel ?? iriFragment(row.provenance)}` : undefined
          const className = cn("diagram-field block h-[21px] w-full truncate border-t px-2.5 text-left text-xs",
            target ? "hover:bg-muted" : "cursor-default",
            row.iri && selected === row.iri && "bg-sky-200 dark:bg-sky-800",
            row.provenance && "italic text-muted-foreground")
          const content = <>{row.provenance && <span aria-label="Inherited">↳ </span>}{row.text}</>
          return <DefinitionTooltip key={i} heading={row.text} definition={row.definition} meta={meta} side="right">
            {target
              ? <button type="button" onClick={() => onSelect(target)} className={className}>{content}</button>
              : <div className={className}>{content}</div>}
          </DefinitionTooltip>
        })}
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
        {!node.isCenter && <div className={cn("diagram-node-actions absolute -top-7 hidden h-7 items-end pb-0.5 group-hover:flex group-focus-within:flex", count ? "right-5" : "right-0")}>
          <div className="flex rounded border bg-background shadow-sm">
            <NodeAction label="Focus diagram here" onClick={() => onFocus(node.iri)}><Focus /></NodeAction>
            <NodeAction label="Hide node" onClick={() => onHide(node.id)}><EyeOff /></NodeAction>
          </div>
        </div>}
      </div>
        return node.kind === "class" && revealType ? <ContextMenu key={node.id}>
          <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
          <ContextMenuContent><ContextMenuItem onSelect={() => { onSelect(node.iri); revealType(node.iri) }}>
            Show in type hierarchy
          </ContextMenuItem></ContextMenuContent>
        </ContextMenu> : card
      })}
    </div>
    {nodes.length > 0 && arranging && <div role="status" className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">
      <span className="rounded-md border bg-background/95 px-3 py-1.5 shadow-sm animate-in fade-in delay-300 fill-mode-both">Arranging diagram…</span>
    </div>}
    {!nodes.length && <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">No classes to display.</div>}
    {error && <div role="alert" className="absolute left-3 top-3 rounded border bg-background p-2 text-sm">Diagram layout failed. <button className="underline" onClick={rerun}>Retry</button></div>}
    <div className="absolute bottom-3 right-3 flex items-center rounded-md border bg-background/95 p-1 shadow-sm" onPointerDown={e => e.stopPropagation()}>
      <NodeAction label="Arrange diagram" onClick={rerun}><Workflow /></NodeAction>
      <NodeAction label="Fit diagram" onClick={() => {
        autoFit.current = true
        if (surface.current) setCamera(fitCamera(draw(nodes, edges, positions, preferences), surface.current))
      }}><Maximize /></NodeAction>
      <NodeAction label="Zoom out" onClick={() => zoom(1 / 1.25)}><Minus /></NodeAction>
      <NodeAction label="Zoom in" onClick={() => zoom(1.25)}><Plus /></NodeAction>
    </div>
  </div></Tooltip.Provider>
})

function iriFragment(iri: string): string {
  const parts = iri.split(/[#/:]/)
  return parts[parts.length - 1] || iri
}

function DefinitionTooltip({
  heading,
  definition,
  meta,
  side = "bottom",
  children,
}: {
  heading: string
  definition?: string
  meta?: string
  side?: "top" | "right" | "bottom" | "left"
  children: React.ReactElement
}) {
  if (!definition && !meta) return children
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={side}
          sideOffset={7}
          collisionPadding={12}
          className="pointer-events-none z-50 max-w-[min(20rem,85vw)] rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg [overflow-wrap:anywhere] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-100"
        >
          <div className="font-medium text-foreground">{heading}</div>
          {definition && (
            <p className="mt-1 max-h-[40vh] overflow-hidden whitespace-pre-wrap leading-relaxed text-muted-foreground">
              {definition}
            </p>
          )}
          {meta && (
            <div className={cn("text-[11px] italic text-muted-foreground", definition && "mt-1.5 border-t pt-1")}>
              {meta}
            </div>
          )}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

function NodeAction({ label, onClick, disabled, children }: { label: string; onClick: React.MouseEventHandler<HTMLButtonElement>; disabled?: boolean; children: React.ReactNode }) {
  return <Button type="button" variant="ghost" size="icon" className="h-6 w-7 rounded-sm [&_svg]:h-3.5 [&_svg]:w-3.5"
    aria-label={label} title={label} onClick={onClick} disabled={disabled}>{children}</Button>
}
