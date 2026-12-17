"use client"

import { scopeParams, type OntologyScope } from "@/lib/ontology-scope"
import { useOntology } from "@/components/ontology-picker"
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter, useSearchParams } from "next/navigation"
import { ListTree, Network, Settings2 } from "lucide-react"
import { DEFAULT_OVERVIEW_METHOD, DEFAULT_OVERVIEW_SIZE, isOverviewSize, type OverviewSize, type DiagramNode, type DiagramResponse, type SavedDiagram } from "@acme/shared"

import { useVocabulary } from "@/hooks/use-vocabulary"
import { usePreferredLanguage } from "@/hooks/use-preferred-language"
import { DIAGRAM_QUERY_STALE_TIME_MS, diagramQueryKey, fetchDiagram } from "@/hooks/use-diagram"
import { readCenter, readRadius, updateUrlParams } from "@/lib/url-state"
import { apiGetJson } from "@/lib/api"
import { loadDiagram } from "@/lib/saved-diagrams"
import { addNeighbors, initialOmissions, neighborCounts, presentDiagram, withoutOmissions, type ViewOptions } from "@/lib/diagram-presentation"
import { RelationshipPreferences, useRelationshipPreferences } from "./relationship-preferences"
import { DiagramCanvas, type CanvasHandle } from "./diagram-canvas"
import { NeighborPicker, type NodeControls } from "./neighbor-picker"
import { DiagramLibrary } from "./diagram-library"
import { OverviewHighlights, OverviewSizePicker, overviewMethodLabels } from "./overview-controls"

export function DiagramView() {
  const { scope } = useOntology()
  const params = useSearchParams()
  const router = useRouter()
  const iri = readCenter(params) ?? ""
  const name = iri ? undefined : params.get("drawing") || undefined
  const radius = readRadius(params)
  const method = DEFAULT_OVERVIEW_METHOD
  const requestedSize = params.get("size")
  const size = isOverviewSize(requestedSize) ? requestedSize : DEFAULT_OVERVIEW_SIZE
  const liveOverview = !iri && !name
  const lang = usePreferredLanguage()
  const client = useQueryClient()
  const [openError, setOpenError] = React.useState("")
  const mounted = React.useRef(false)
  React.useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [reload, bumpReload] = React.useReducer(n => n + 1, 0)
  const overviewParams = scopeParams(scope, { lang, method, size })
  const model = useQuery({ queryKey: iri ? diagramQueryKey(iri, radius, scope, lang) : ["overview", scope, lang, method, size],
    queryFn: () => iri ? fetchDiagram(iri, radius, scope, lang) :
      apiGetJson<DiagramResponse>(`/diagram/overview?${overviewParams}`, { telemetryKey: "diagram.overview" }), enabled: !name, staleTime: DIAGRAM_QUERY_STALE_TIME_MS })
  const stored = useQuery({ queryKey: ["saved-diagram", scope, name],
    queryFn: () => loadDiagram(name!, scope), enabled: !!name, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false })
  const graph = name ? stored.data?.graph : model.data
  function go(updates: Record<string, string | undefined | null>) {
    router.push(`?${updateUrlParams(params, updates)}`, { scroll: false })
  }
  async function open(n: string) {
    setOpenError("")
    try {
      await client.fetchQuery({ queryKey: ["saved-diagram", scope, n], queryFn: () => loadDiagram(n, scope), staleTime: 0 })
      // A slow read from the previous ontology must not navigate away from the newly opened one.
      if (!mounted.current) return
      if (n === name) bumpReload()
      else go({ drawing: n, center: null, entity: null, overview: null, radius: null, details: "off" })
    } catch { setOpenError(`Could not open “${n}”. Please retry.`) }
  }
  const showOverview = (nextSize: OverviewSize) => go({ size: nextSize, overview: "1", method: null, center: null, entity: null, drawing: null, radius: null, details: "off" })
  const overview = () => showOverview(name && graph && !graph.center ? graph.overviewSize ?? DEFAULT_OVERVIEW_SIZE : size)
  const picker = liveOverview ? <OverviewSizePicker size={size} onChange={showOverview} /> : null
  if (!graph) {
    const query = name ? stored : model
    return <section className="flex h-full flex-col rounded-md border">
      <header className="flex items-center justify-end gap-2 border-b px-3 py-2">
        {picker ?? <button className="diagram-menu-trigger" onClick={overview}><Network /> Overview</button>}
        <DiagramLibrary scope={scope} onOpen={open} />
      </header>
      {openError && <p role="alert">{openError}</p>}
      <div role="status" className="m-auto p-4 text-sm">
        {query.isError ? <>Could not load the diagram. <button className="underline" onClick={() => query.refetch()}>Retry</button></> : "Loading diagram…"}
      </div>
    </section>
  }
  return <><DiagramEditor key={JSON.stringify([scope, iri, radius, name, lang, reload, liveOverview ? method : null, liveOverview ? size : null])}
    initial={graph} saved={name ? stored.data : undefined} name={name} scope={scope}
    selected={params.get("entity") ?? (iri || undefined)} open={open} overview={overview} sizePicker={picker}
    select={entity => go({ entity, details: "on", ...(iri ? { center: iri } : name ? {} : { overview: "1" }) })}
    focus={entity => go({ center: entity, entity, pane: "diagram", details: "on", drawing: null, overview: null })}
    radius={r => go({ center: graph.center, entity: graph.center, radius: String(r), drawing: null, overview: null })} />
    {openError && <div role="alert" className="fixed bottom-4 left-4 z-50 rounded border bg-background p-3 text-sm">{openError}</div>}</>
}

interface EditorProps {
  initial: DiagramResponse; saved?: SavedDiagram; name?: string; scope: OntologyScope; selected?: string
  sizePicker: React.ReactNode
  open(name: string): void; overview(): void; select(iri: string): void; focus(iri: string): void; radius(r: number): void
}
function DiagramEditor({ initial, saved, name, scope, selected, open, overview, sizePicker, select, focus, radius }: EditorProps) {
  const { t } = useVocabulary()
  const [graph, setGraph] = React.useState(initial)
  const [omitted, setOmitted] = React.useState(() => saved ? new Set(saved.omittedIds) : initialOmissions(initial))
  const [hidden, setHidden] = React.useState(() => new Set(saved?.hiddenIds))
  const [expanded, setExpanded] = React.useState(() => new Set(saved?.expandedIds))
  const [unfolded, setUnfolded] = React.useState(() => new Set(saved?.unfoldedIds))
  const [allRows, setAllRows] = React.useState(() => new Set(saved?.allRowIds))
  const [picker, setPicker] = React.useState<{ node?: DiagramNode; trigger: HTMLButtonElement }>()
  const [options, setOptions] = React.useState<ViewOptions>({
    cardinalities: saved?.options.cardinalities ?? false, compact: saved?.options.uml ?? false,
    showInherited: saved?.options.showInherited ?? true, showIndirect: saved?.options.showIndirect ?? true,
  })
  const [defaults, storePreferences] = useRelationshipPreferences(scope)
  const [localPrefs, setLocalPrefs] = React.useState(saved?.layoutPreferences)
  const preferences = localPrefs ?? defaults
  const canvas = React.useRef<CanvasHandle>(null)
  const active = React.useMemo(() => withoutOmissions(graph, omitted), [graph, omitted])
  const visible = React.useMemo(() => presentDiagram(active, hidden, unfolded, options, expanded, allRows),
    [active, hidden, unfolded, options, expanded, allRows])
  const counts = React.useMemo(() => neighborCounts(graph, visible.shownIds, options.showInherited),
    [graph, visible.shownIds, options.showInherited])
  const controls: NodeControls = {
    scope, graph, hidden: new Set([...hidden, ...omitted]), shownIds: visible.shownIds, filters: options,
    hide: id => setHidden(prev => new Set(prev).add(id)),
    show(ids, source, addition) {
      if (addition) setGraph(prev => addNeighbors(prev, addition, ids))
      if (source) setExpanded(prev => new Set(prev).add(source.id))
      const remaining = (prev: Set<string>) => new Set([...prev].filter(id => !ids.has(id)))
      setHidden(remaining)
      setOmitted(remaining)
    },
  }
  const centerLabel = graph.nodes.find(n => n.isCenter)?.label
  function toggle(prev: Set<string>, id: string) {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }
  function snapshot(): SavedDiagram | null {
    const geometry = canvas.current?.geometry()
    return geometry ? { version: 1, graph, ...geometry, layoutPreferences: preferences,
      options: { cardinalities: options.cardinalities, uml: options.compact, showInherited: options.showInherited, showIndirect: options.showIndirect }, allRowIds: [...allRows],
      hiddenIds: [...hidden], omittedIds: [...omitted], unfoldedIds: [...unfolded], expandedIds: [...expanded] } : null
  }
  return <section aria-label="Ontology diagram" className="relative flex h-full min-h-[20rem] flex-col rounded-md border bg-background">
    <header className="z-20 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b bg-card px-3 py-2">
      <div className="min-w-0 flex-[1_1_12rem]">
        <h1 className="truncate text-sm font-semibold" title={name || centerLabel}>{name || centerLabel || "Ontology overview"}</h1>
        <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
          <button className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-300"
            aria-haspopup="dialog" title="Show or hide diagram nodes" onClick={e => setPicker({ trigger: e.currentTarget })}>
            <ListTree size={13} /> {visible.shownIds.size}{visible.shownIds.size !== graph.nodes.length && ` of ${graph.nodes.length}`}{graph.center && graph.truncated && " loaded"} nodes
          </button>
          {visible.shownIds.size > visible.nodes.length && <span>({visible.shownIds.size - visible.nodes.length} inline)</span>}
          <span>· {visible.edges.length} relationships</span>
          {!graph.center && <span>· {overviewMethodLabels[graph.overviewMethod ?? "hubs"]}</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {sizePicker}
        {(graph.center || name) && <button className="diagram-menu-trigger" onClick={overview}><Network /> Overview</button>}
        <details className="relative" name="diagram-toolbar">
          <summary className="diagram-menu-trigger"><Settings2 /> View</summary>
          <div className="diagram-menu">
            {graph.center && <label className="flex items-center justify-between gap-2 text-xs">Neighborhood radius
              <select aria-label="Neighborhood radius" className="rounded border bg-background px-2 py-1" value={graph.radius}
                onChange={e => radius(Number(e.target.value))}><option value="1">1 step</option><option value="2">2 steps</option></select>
            </label>}
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={options.showInherited}
              onChange={e => setOptions({ ...options, showInherited: e.target.checked })} /> Show inherited</label>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={options.showIndirect}
              onChange={e => setOptions({ ...options, showIndirect: e.target.checked })} /> Show indirect</label>
            <p className="ml-5 text-[11px] text-muted-foreground">Show paths through hidden nodes.</p>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={options.cardinalities}
              onChange={e => setOptions({ ...options, cardinalities: e.target.checked })} /> Show cardinalities</label>
            <div>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={options.compact}
                onChange={e => setOptions({ ...options, compact: e.target.checked })} /> Compact mode</label>
              <p className="ml-5 mt-1 text-[11px] text-muted-foreground">Show properties, parts and classifier values inside their classes where possible.</p>
            </div>
            <RelationshipPreferences edges={graph.edges} preferences={preferences} onChange={p => { setLocalPrefs(p); storePreferences(p) }} />
            <details className="border-t pt-2 text-xs">
              <summary className="cursor-pointer font-medium">Legend</summary>
              <dl className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
                <dt className="h-3 rounded-sm border-2 border-sky-600 bg-sky-100 dark:border-sky-400 dark:bg-sky-900" /><dd>Diagram focus</dd>
                <dt className="h-3 rounded-sm border-2 border-sky-600" /><dd>Selected node</dd>
                <dt className="text-center text-muted-foreground">+</dt><dd>More neighbors available</dd>
                <dt className="h-3 rounded-sm border bg-card" /><dd>{t("class")}</dd>
                <dt className="h-3 rounded-[50%] border border-violet-600 bg-violet-50 dark:border-violet-400 dark:bg-violet-950" /><dd>{t("individual")}</dd>
                <dt className="text-center">▷</dt><dd>Superclass or type</dd>
                <dt className="border-t border-dashed" /><dd>Inherited or instance link</dd>
                <dt className="border-t-2 border-dotted border-amber-600" /><dd>Path through a hidden node</dd>
              </dl>
            </details>
          </div>
        </details>
        <DiagramLibrary scope={scope} name={name} snapshot={snapshot} onOpen={open} />
      </div>
    </header>
    {graph.overviewMethod === "pitch" && <OverviewHighlights {...visible} select={select} />}
    {picker && <NeighborPicker key={picker.node?.id ?? "all"} {...picker} {...controls} omitted={omitted.size} close={() => setPicker(undefined)} />}
    <CanvasBoundary><DiagramCanvas ref={canvas} {...visible} counts={counts} options={options} preferences={preferences} saved={saved} selected={selected}
      onSelect={select} onFocus={focus} onExpand={(node, trigger) => setPicker({ node, trigger })} onFold={id => setUnfolded(prev => toggle(prev, id))}
      onMore={id => setAllRows(prev => toggle(prev, id))}
      onHide={controls.hide} /></CanvasBoundary>
    {(graph.center || !graph.nodes.length) && <footer className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
      {!graph.center ? "This ontology contains no named classes."
        : graph.truncated ? "Neighborhood limited. Expand individual nodes to explore further."
        : !graph.edges.length ? "No relationships found for this entity."
        : counts.size ? "Select a node for details. Use the + to explore its neighbors." : "Select a node for details. Drag to move it."}
    </footer>}
  </section>
}

class CanvasBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { console.error("Could not draw the diagram", error) }

  render() {
    if (!this.state.failed) return this.props.children
    return <div role="alert" className="m-auto p-4 text-sm">
      Could not draw the diagram. <button className="underline" onClick={() => this.setState({ failed: false })}>Retry</button>
    </div>
  }
}
