"use client"

import { scopeParams, type OntologyScope } from "@/lib/ontology-scope"
import { useOntology } from "@/components/ontology-picker"
import * as React from "react"
import * as Tooltip from "@radix-ui/react-tooltip"
import { ChevronRight, ChevronDown, Search, Diamond, GitFork } from "lucide-react"
import { useRouter, useSearchParams } from "next/navigation"
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso"
import { TypeTreeNode } from "@acme/shared"
import { useQueryClient } from "@tanstack/react-query"

import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { fetchTypeTree, typeTreeQueryKey, useFilteredTypeTree, useTypeTree } from "@/hooks/use-type-tree"
import { useDebounce } from "@/hooks/use-debounce"
import { apiGetJson } from "@/lib/api"
import { branchKey, flattenFilteredTree, pathAtRow, revealBranches } from "@/lib/type-tree-filter"
import { entityQueryKey, fetchEntity, ENTITY_QUERY_STALE_TIME_MS } from "@/hooks/use-entity"
import { useIndividuals } from "@/hooks/use-individuals"
import { usePreferredLanguage } from "@/hooks/use-preferred-language"
import { useVocabulary } from "@/hooks/use-vocabulary"
import { updateUrlParams } from "@/lib/url-state"

// Individuals listed under an expanded class, a page at a time.
const TREE_INDIVIDUALS_PAGE_SIZE = 20

interface FlattenedNode extends TypeTreeNode {
  rowKind: "class"
  parentIri?: string
  branch: string
  depth: number
  isExpanded: boolean
  areChildrenLoaded?: boolean
}

type TreeRow =
  | FlattenedNode
  | { rowKind: "individual"; iri: string; label: string; depth: number }
  | { rowKind: "loading"; key: string; depth: number }
  | { rowKind: "more"; classIri: string; depth: number; shown: number; total: number }

interface LoadedIndividuals {
  items: { iri: string; label: string }[]
  total: number
  isFetching: boolean
}

function isExpandable(node: TypeTreeNode) {
  return node.hasChildren || (node.individualCount ?? 0) > 0
}

export function TypeNavigator({ scope, visible, selected, request }: {
  scope: OntologyScope; visible: boolean; selected: string | null; request: { iri: string } | null
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const queryClient = useQueryClient()
  const [filter, setFilter] = React.useState("")
  const [expandedNodes, setExpandedNodes] = React.useState<Set<string>>(new Set())
  
  // We fetch the root level initially
  const { data: rootNodes, isLoading, error, refetch } = useTypeTree(undefined, 1, scope)

  // A non-empty filter is answered by the server over the whole hierarchy,
  // not just the branches that happen to be loaded here.
  const trimmedFilter = filter.trim()
  const isFiltering = trimmedFilter.length > 0
  const debouncedFilter = useDebounce(trimmedFilter, 250)
  const filtered = useFilteredTypeTree(isFiltering ? debouncedFilter : "", scope)
  const isFilterPending = isFiltering && (debouncedFilter !== trimmedFilter || filtered.isFetching)
  
  // We need a way to fetch children on demand. 
  // Since useTypeTree is a hook, we can't call it conditionally inside a loop or callback easily.
  // Instead, we'll maintain a map of loaded children.
  const [loadedChildren, setLoadedChildren] = React.useState<Record<string, TypeTreeNode[]>>({})
  const [loadedIndividuals, setLoadedIndividuals] = React.useState<Record<string, LoadedIndividuals>>({})
  // How many pages of individuals each class should show; grows with "Show more".
  const [requestedIndividualPages, setRequestedIndividualPages] = React.useState<Record<string, number>>({})
  const lang = usePreferredLanguage()
  // Loaded children are kept per node in state; drop them so expanded nodes refetch in the new language.
  React.useEffect(() => {
    setLoadedChildren({})
  }, [lang])

  const handleIndividualsLoaded = React.useCallback((classIri: string, loaded: LoadedIndividuals) => {
    setLoadedIndividuals((prev) => {
      const current = prev[classIri]
      if (
        current
        && current.isFetching === loaded.isFetching
        && current.total === loaded.total
        && current.items === loaded.items
      ) {
        return prev
      }
      return { ...prev, [classIri]: loaded }
    })
  }, [])

  const showMoreIndividuals = (classIri: string) => {
    setRequestedIndividualPages((prev) => ({ ...prev, [classIri]: (prev[classIri] ?? 1) + 1 }))
  }
  
  // Filter matches start open. Keep their overrides separate from ordinary browsing.
  const [collapsedMatches, setCollapsedMatches] = React.useState(new Set<string>())
  React.useEffect(() => setCollapsedMatches(new Set()), [trimmedFilter])
  const toggleExpand = (node: FlattenedNode) => {
    const update = isFiltering ? setCollapsedMatches : setExpandedNodes
    update(previous => {
      const next = new Set(previous)
      if (!next.delete(node.branch)) next.add(node.branch)
      return next
    })
  }

  const { rows: flattenTree, individualClasses } = React.useMemo(() => {
    const rows: TreeRow[] = []
    const classesWithIndividuals = new Set<string>()
    if (isFiltering) {
      for (const { node, depth, key, parentIri } of flattenFilteredTree(filtered.data ?? [], collapsedMatches)) {
        rows.push({ ...node, rowKind: "class", depth, parentIri, branch: key, isExpanded: node.children.length > 0 && !collapsedMatches.has(key), areChildrenLoaded: true })
      }
      return { rows, individualClasses: [] as string[] }
    }
    if (!rootNodes) return { rows, individualClasses: [] as string[] }

    const ancestors = new Set<string>()
    const traverse = (nodes: TypeTreeNode[], depth: number, parentIri?: string) => {
      for (const node of nodes) {
        if (ancestors.has(node.iri)) continue
        const branch = branchKey([...ancestors, node.iri])
        const isExpanded = expandedNodes.has(branch)
        const loaded = loadedChildren[node.iri]
        const children = loaded || node.children || []
        const areChildrenLoaded = !!loaded || (!!node.children && node.children.length > 0)

        rows.push({ ...node, rowKind: "class", depth, parentIri, branch, isExpanded, areChildrenLoaded })

        if (!isExpanded) continue

        // Subclasses first...
        if (children.length > 0) {
          ancestors.add(node.iri)
          traverse(children, depth + 1, node.iri)
          ancestors.delete(node.iri)
        } else if (node.hasChildren && !areChildrenLoaded) {
          rows.push({ rowKind: "loading", key: `${node.iri}|children`, depth: depth + 1 })
        }

        // ...then the class's own individuals, paged.
        const individualCount = node.individualCount ?? 0
        if (individualCount === 0) continue
        classesWithIndividuals.add(node.iri)

        const individuals = loadedIndividuals[node.iri]
        for (const individual of individuals?.items ?? []) {
          rows.push({ rowKind: "individual", iri: individual.iri, label: individual.label, depth: depth + 1 })
        }
        const shown = individuals?.items.length ?? 0
        const total = individuals?.total ?? individualCount
        if (!individuals || individuals.isFetching) {
          rows.push({ rowKind: "loading", key: `${node.iri}|individuals`, depth: depth + 1 })
        } else if (shown < total) {
          rows.push({ rowKind: "more", classIri: node.iri, depth: depth + 1, shown, total })
        }
      }
    }

    traverse(rootNodes, 0)
    return { rows, individualClasses: [...classesWithIndividuals] }
  }, [rootNodes, expandedNodes, loadedChildren, loadedIndividuals, isFiltering, filtered.data, collapsedMatches])

  const list = React.useRef<VirtuosoHandle>(null)
  const [listHeight, setListHeight] = React.useState(0)
  const firstVisible = React.useRef(0)
  const [results, setResults] = React.useState<{ query: string; index: number } | null>(null)
  const restore = React.useRef<number | null>(null)
  const [chosen, setChosen] = React.useState<string[] | null>(null)
  const pendingJump = React.useRef<{ iri: string; parent: string } | null>(null)
  const [jumpRequest, requestJump] = React.useReducer((n: number) => n + 1, 0)
  const [destination, setDestination] = React.useState<string | null>(null)
  const jumpPath = React.useRef<string[] | null>(null)
  const [scrollPath, setScrollPath] = React.useState<string[] | null>(null)
  const [notice, setNotice] = React.useState("")
  const consumed = React.useRef<typeof request>(null)
  const rowsRef = React.useRef(flattenTree)
  rowsRef.current = flattenTree

  // Only an explicit reveal may leave a search in progress.
  React.useEffect(() => {
    if (!visible || !request || request.iri !== selected || request === consumed.current) return
    consumed.current = request
    if (isFiltering) {
      setResults({ query: filter, index: firstVisible.current })
      setFilter("")
    }
    pendingJump.current = null
    setChosen([request.iri]) // a new request, including repeated reveals of the same type
  }, [visible, request, selected, isFiltering, filter])

  const { ontology, workspace } = scope
  React.useEffect(() => {
    setScrollPath(null)
    setNotice("")
    const jump = pendingJump.current
    if (!visible || isFiltering || (!selected && !jump)) return
    let active = true
    const scope = { ontology, workspace }
    async function reveal(iri: string) {
      const current = rowsRef.current
      const shown = current.findIndex(row => row.rowKind === "class" && row.iri === iri)
      const fetchPath = (id: string) => queryClient.fetchQuery({
        queryKey: ["types", "path", id, scope, lang],
        queryFn: () => apiGetJson<string[]>(`/types/path?${scopeParams(scope, { iri: id, lang })}`, { telemetryKey: "types.path" }),
        staleTime: 300_000,
      })
      let path: string[]
      if (jump) {
        const parentIndex = current.findIndex(row => row.rowKind === "class" && row.iri === jump.parent)
        const branch = parentIndex >= 0 ? pathAtRow(current, parentIndex) : await fetchPath(jump.parent)
        path = branch.length && !branch.includes(iri) ? [...branch, iri] : []
      } else {
        path = chosen && chosen.length > 1 && chosen[chosen.length - 1] === iri ? chosen
          : shown >= 0 ? pathAtRow(current, shown) : await fetchPath(iri)
      }
      if (!active) return
      if (!path.length) {
        if (jump || request?.iri === iri) setNotice("This type has no location in the hierarchy.")
        return
      }
      const parents = path.slice(0, -1)
      // Load complete sibling lists even when an ancestor is outside the virtual viewport.
      const branches = await Promise.all(parents.map(async parent => [parent, await queryClient.fetchQuery({
        queryKey: typeTreeQueryKey(parent, 1, scope, lang),
        queryFn: () => fetchTypeTree(parent, 1, scope, lang),
        staleTime: 300_000,
      })] as const))
      if (!active) return
      setLoadedChildren(prev => ({ ...prev, ...Object.fromEntries(branches) }))
      setExpandedNodes(prev => new Set([...prev, ...revealBranches(path)]))
      jumpPath.current = jump ? path : null
      setDestination(jump ? branchKey(path) : null)
      setScrollPath(path)
    }
    reveal(jump?.iri ?? selected!)
      .catch(() => { if (active) setNotice("Could not reveal this type in the hierarchy.") })
      .finally(() => { if (active && pendingJump.current === jump) pendingJump.current = null })
    return () => { active = false }
  }, [selected, visible, isFiltering, chosen, jumpRequest, request, ontology, workspace, lang, queryClient])

  React.useEffect(() => {
    if (isFiltering) {
      if (restore.current !== null && !isFilterPending && filtered.data && list.current) {
        list.current.scrollToIndex({ index: Math.min(restore.current, flattenTree.length - 1), align: "start" })
        restore.current = null
      }
      return
    }
    if (!scrollPath || !list.current || !listHeight) return
    const index = flattenTree.findIndex((row, i) => row.rowKind === "class"
      && row.iri === scrollPath[scrollPath.length - 1] && row.depth === scrollPath.length - 1
      && pathAtRow(flattenTree, i).every((iri, j) => iri === scrollPath[j]))
    if (index >= 0) {
      if (jumpPath.current === scrollPath) {
        const frame = requestAnimationFrame(() => {
          list.current?.scrollToIndex({ index, align: "center" })
          setScrollPath(null)
        })
        return () => cancelAnimationFrame(frame)
      }
      // Wait until Virtuoso has committed the new data and measured its viewport.
      const frame = requestAnimationFrame(() => list.current?.scrollIntoView({
        index, done: () => setScrollPath(current => current === scrollPath ? null : current),
      }))
      return () => cancelAnimationFrame(frame)
    }
  }, [scrollPath, flattenTree, isFiltering, isFilterPending, filtered.data, listHeight])

  const handleNodeClick = (iri: string, index?: number) => {
    pendingJump.current = null
    setDestination(null)
    if (index !== undefined) {
      setChosen(pathAtRow(flattenTree, index))
      if (isFiltering) {
        setResults({ query: filter, index: firstVisible.current })
        setFilter("")
      }
    }
    const params = updateUrlParams(searchParams, {
      center: iri,
      entity: iri,
      pane: "diagram",
      details: "on"
    })
    router.push(`?${params.toString()}`)
  }

  const handleNodeHover = (iri: string) => {
    queryClient.prefetchQuery({
      queryKey: entityQueryKey(iri, scope, lang),
      queryFn: () => fetchEntity(iri, scope, lang),
      staleTime: ENTITY_QUERY_STALE_TIME_MS
    })
  }

  if (error) {
    return (
      <div className="p-4 text-destructive text-sm space-y-2">
        <div>Error loading types.</div>
        <Button size="sm" variant="outline" onClick={() => refetch()}>
          Retry
        </Button>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="p-4 space-y-2">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      <div className="p-2 border-b">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Filter types..." 
            value={filter}
            onChange={(e) => { setFilter(e.target.value); setResults(null); restore.current = null }}
            className="pl-8 h-8"
          />
        </div>
        {results && !isFiltering && <button className="mt-2 text-sm text-primary hover:underline" onClick={() => {
          restore.current = results.index
          setFilter(results.query)
          setResults(null)
        }}>Back to results for “{results.query}”</button>}
        {notice && <p role="status" className="mt-2 text-sm text-muted-foreground">{notice}</p>}
      </div>

      {individualClasses.map((classIri) => (
        <IndividualsFetcher
          key={classIri}
          classIri={classIri}
          scope={scope}
          requestedPages={requestedIndividualPages[classIri] ?? 1}
          onLoaded={handleIndividualsLoaded}
        />
      ))}

      <div className="flex-1">
        {flattenTree.length === 0 ? (
          <div className="p-4 text-sm text-muted-foreground">
            {!isFiltering
              ? "No types available in this ontology."
              : isFilterPending
                ? "Searching..."
                : filtered.isError
                  ? "Filtering failed."
                  : "No types match this filter."}
          </div>
        ) : (
        <Tooltip.Provider delayDuration={100} skipDelayDuration={350}>
        <Virtuoso
          style={{ height: '100%' }}
          ref={list}
          totalListHeightChanged={setListHeight}
          rangeChanged={({ startIndex }) => { firstVisible.current = startIndex }}
          data={flattenTree}
          computeItemKey={(index, row) => rowKey(row, index)}
          itemContent={(index, row) => {
            switch (row.rowKind) {
              case "class":
                return (
                  <NodeItem
                    selected={selected === row.iri}
                    destination={!isFiltering && destination === row.branch}
                    onArrive={() => setDestination(null)}
                    onJump={parent => {
                      if (isFiltering) {
                        setResults({ query: filter, index: firstVisible.current })
                        setFilter("")
                      }
                      pendingJump.current = { iri: row.iri, parent }
                      requestJump()
                    }}
                    node={row}
                    isFiltered={isFiltering}
                    onToggle={() => toggleExpand(row)}
                    onClick={() => handleNodeClick(row.iri, index)}
                    onHover={() => handleNodeHover(row.iri)}
                    onLoadChildren={(children) => setLoadedChildren(prev => {
                      if (prev[row.iri]) return prev
                      return { ...prev, [row.iri]: children }
                    })}
                  />
                )
              case "individual":
                return (
                  <IndividualItem
                    row={row}
                    onClick={() => handleNodeClick(row.iri)}
                    onHover={() => handleNodeHover(row.iri)}
                  />
                )
              case "more":
                return (
                  <button
                    type="button"
                    className="w-full truncate whitespace-nowrap text-left py-1 px-2 text-xs text-primary hover:underline"
                    style={{ paddingLeft: `${row.depth * 1.5 + 1.75}rem` }}
                    onClick={() => showMoreIndividuals(row.classIri)}
                  >
                    Show {Math.min(TREE_INDIVIDUALS_PAGE_SIZE, row.total - row.shown)} more
                    <span className="text-muted-foreground"> ({row.shown} of {row.total} individuals)</span>
                  </button>
                )
              case "loading":
                return (
                  <div
                    className="py-1 px-2 text-sm text-muted-foreground opacity-50 cursor-wait"
                    style={{ paddingLeft: `${row.depth * 1.5 + 1.75}rem` }}
                  >
                    Loading...
                  </div>
                )
            }
          }}
        />
        </Tooltip.Provider>
        )}
      </div>
    </div>
  )
}

function NodeItem({ 
  node, 
  selected,
  destination,
  onArrive,
  onJump,
  isFiltered = false,
  onToggle, 
  onClick,
  onHover,
  onLoadChildren
}: { 
  node: FlattenedNode; 
  selected: boolean;
  destination: boolean;
  onArrive: () => void;
  onJump: (parent: string) => void;
  isFiltered?: boolean;
  onToggle: () => void; 
  onClick: () => void;
  onHover: () => void;
  onLoadChildren: (children: TypeTreeNode[]) => void;
}) {
  const { t } = useVocabulary()
  const parents = (node.parents ?? []).filter(parent => parent.iri !== node.parentIri)
  const parentTitle = "Also a kind of"
  const [tooltipOpen, setTooltipOpen] = React.useState(false)
  const [choosing, setChoosing] = React.useState(false)
  const labelRef = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => {
    if (destination) {
      labelRef.current?.focus({ preventScroll: true })
      onArrive()
    }
  }, [destination, onArrive])
  const goTo = (parent: string) => {
    setTooltipOpen(false)
    setChoosing(false)
    onJump(parent)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger>
        <div 
          className={`flex items-center py-1 px-2 hover:bg-accent/50 text-sm select-none ${selected ? "bg-accent font-medium" : ""}`}
          style={{ paddingLeft: `${node.depth * 1.5 + 0.5}rem` }}
          onMouseEnter={onHover}
        >
          <Button 
            variant="ghost" 
            size="icon" 
            aria-label={`${node.isExpanded ? "Collapse" : "Expand"} ${node.label}`}
            aria-expanded={node.isExpanded}
            disabled={isFiltered ? !node.children.length : !isExpandable(node)}
            className="h-4 w-4 p-0 mr-1 hover:bg-transparent"
            onClick={(e) => {
              e.stopPropagation()
              onToggle()
            }}
          >
            {(isFiltered ? node.children.length > 0 : isExpandable(node)) ? (
              node.isExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />
            ) : (
              <span className="w-3 h-3" />
            )}
          </Button>
          
          <button type="button" ref={labelRef} aria-current={selected || undefined} onClick={onClick} className="min-w-0 truncate rounded-sm text-left focus:ring-2 focus:ring-ring">
            <span className="truncate"><span className={node.matched === false ? "text-muted-foreground" : node.matched ? "font-medium" : undefined}>
              {node.label}
            </span></span>
          </button>

          {parents.length > 0 && (
            <Tooltip.Root open={tooltipOpen && !choosing} onOpenChange={setTooltipOpen}>
              <Tooltip.Trigger asChild>
                <button type="button" aria-label={`${node.label} — ${parentTitle}: ${parents.map(p => p.label).join(", ")}`}
                  className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-md bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-700 hover:bg-blue-100 focus-visible:ring-2 focus-visible:ring-ring dark:bg-blue-950 dark:text-blue-300 dark:hover:bg-blue-900"
                  aria-expanded={parents.length > 1 ? choosing : undefined}
                  onClick={() => parents.length === 1 ? goTo(parents[0].iri) : setChoosing(!choosing)}>
                  <GitFork aria-hidden="true" className="h-3.5 w-3.5" />
                  {node.parents?.length}
                </button>
              </Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Content side="right" sideOffset={7} collisionPadding={10}
                  className="z-50 max-h-[min(60vh,var(--radix-tooltip-content-available-height))] max-w-[min(18rem,85vw)] overflow-y-auto rounded-lg border bg-popover px-3 py-2.5 text-sm text-popover-foreground shadow-lg [overflow-wrap:anywhere] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-100">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <GitFork aria-hidden="true" className="h-3.5 w-3.5" />
                    {parentTitle}
                  </div>
                  <ul className="space-y-1">
                    {parents.map(parent => (
                      <li key={parent.iri} className="flex items-start gap-2">
                        <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-blue-500" />
                        <button type="button" tabIndex={-1} className="text-left hover:underline"
                          onClick={() => goTo(parent.iri)}>{parent.label}</button>
                      </li>
                    ))}
                  </ul>
                </Tooltip.Content>
              </Tooltip.Portal>
            </Tooltip.Root>
          )}

          <div className="ml-2 flex shrink-0 items-center gap-2">
            {node.childCount > 0 && (
               <span className="text-xs text-muted-foreground" title={t("subclasses")}>({node.childCount})</span>
            )}
            {(node.individualCount ?? 0) > 0 && (
               <span
                 className="inline-flex items-center gap-0.5 text-xs text-violet-600 dark:text-violet-400"
                 title={t("individuals")}
               >
                 <Diamond className="h-2.5 w-2.5" />
                 {node.individualCount}
               </span>
            )}
          </div>
          {node.isExpanded && node.hasChildren && !node.areChildrenLoaded && (
             <ChildrenFetcher iri={node.iri} onLoaded={onLoadChildren} />
          )}
        </div>
        {choosing && (
          <div className="mx-2 rounded-md border bg-popover p-2 text-sm" onKeyDown={event => {
            if (event.key === "Escape") { setChoosing(false); labelRef.current?.focus() }
          }}>
            <div className="text-xs text-muted-foreground">{parentTitle}</div>
            {parents.map(parent => <button key={parent.iri} type="button" className="block text-left text-primary hover:underline"
              onClick={() => goTo(parent.iri)}>{parent.label}</button>)}
          </div>
        )}
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onClick={onClick}>
          Show Details
        </ContextMenuItem>
        <ContextMenuItem onClick={() => {
           // Open in center logic (currently same as details, but could be diagram)
           onClick()
        }}>
          Open in Center
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function ChildrenFetcher({ iri, onLoaded }: { iri: string, onLoaded: (children: TypeTreeNode[]) => void }) {
  const { scope } = useOntology()
  const { data } = useTypeTree(iri, 1, scope)
  
  React.useEffect(() => {
    if (data) {
      onLoaded(data)
    }
  }, [data, onLoaded])
  
  return null
}

function rowKey(row: TreeRow, index: number): string {
  switch (row.rowKind) {
    case "class":
      return `c|${row.branch}`
    case "individual":
      return `i|${index}|${row.iri}`
    case "loading":
      return `l|${index}|${row.key}`
    case "more":
      return `m|${index}|${row.classIri}`
  }
}

function IndividualItem({
  row,
  onClick,
  onHover
}: {
  row: Extract<TreeRow, { rowKind: "individual" }>
  onClick: () => void
  onHover: () => void
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger>
        <div
          className="flex items-center py-1 px-2 hover:bg-accent/50 cursor-pointer text-sm select-none"
          style={{ paddingLeft: `${row.depth * 1.5 + 0.5}rem` }}
          onClick={onClick}
          onMouseEnter={onHover}
          title={row.iri}
        >
          <span className="w-4 h-4 mr-1 flex items-center justify-center">
            <Diamond className="h-3 w-3 text-violet-600 dark:text-violet-400" />
          </span>
          <span className="truncate flex-1 italic">{row.label}</span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onClick={onClick}>Show Details</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

// Lives outside the virtualized list so loading survives scrolling.
function IndividualsFetcher({
  classIri,
  scope,
  requestedPages,
  onLoaded
}: {
  classIri: string
  scope: OntologyScope
  requestedPages: number
  onLoaded: (classIri: string, loaded: LoadedIndividuals) => void
}) {
  const { data, hasNextPage, isFetching, isFetchingNextPage, isError, fetchNextPage } =
    useIndividuals(classIri, TREE_INDIVIDUALS_PAGE_SIZE, scope)

  const loadedPages = data?.pages.length ?? 0
  React.useEffect(() => {
    if (loadedPages > 0 && loadedPages < requestedPages && hasNextPage && !isFetchingNextPage) {
      fetchNextPage()
    }
  }, [loadedPages, requestedPages, hasNextPage, isFetchingNextPage, fetchNextPage])

  const items = React.useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data])
  // On error, settle on what loaded so the row doesn't spin forever (the API layer toasts).
  const total = isError ? items.length : data?.pages[0]?.total ?? 0
  const pending = !isError && (!data || isFetching || (loadedPages < requestedPages && !!hasNextPage))

  React.useEffect(() => {
    if (data || isFetching || isError) {
      onLoaded(classIri, { items, total, isFetching: pending })
    }
  }, [classIri, data, items, total, pending, isFetching, isError, onLoaded])

  return null
}
