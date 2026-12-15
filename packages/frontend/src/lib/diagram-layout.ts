import type { ELK, ElkNode } from 'elkjs/lib/elk-api'
import { relationshipDirection, type LayoutDirection, type LayoutPreferences } from './relationship-preferences'

export type { LayoutPreferences } from './relationship-preferences'
export { routeDiagramEdges } from './diagram-routing'

export interface Point { x: number; y: number }
export interface LayoutNode { id: string; isCenter?: boolean; width: number; height: number; shape?: 'rectangle' | 'ellipse' }
export type LayoutBox = LayoutNode & Point
export interface LayoutEdge { id: string; source: string; target: string; property?: string; kind?: string; label?: string; labelLines?: string[]; cardinalityLabel?: string }

type Connection = Pick<LayoutEdge, 'source' | 'target' | 'label' | 'labelLines'>
let engine: Promise<ELK> | undefined

async function loadEngine(): Promise<ELK> {
  if (typeof Worker !== 'undefined') {
    // Webpack emits the worker alongside the application's versioned assets,
    // including the configured base path when mounted under a URL prefix.
    let worker: Worker | undefined
    try {
      const { default: Elk } = await import('elkjs/lib/elk-api.js')
      worker = new Worker(new URL('elkjs/lib/elk-worker.min.js', import.meta.url).toString())
      const client = new Elk({ workerFactory: () => worker! })
      // elk-api doesn't reject pending requests when a worker fails to load.
      await new Promise<void>((resolve, reject) => {
        worker!.onerror = reject
        client.knownLayoutAlgorithms().then(() => resolve(), reject)
      })
      worker.onerror = null
      return client
    } catch (error) {
      worker?.terminate()
      console.warn('Diagram layout worker unavailable, using the bundled engine.', error)
    }
  }
  const { default: Elk } = await import('elkjs/lib/elk.bundled.js')
  return new Elk()
}

async function layered<T extends LayoutNode>(nodes: readonly T[], edges: readonly Connection[], direction: 'DOWN' | 'RIGHT', compact: boolean) {
  engine ??= loadEngine().catch(error => { engine = undefined; throw error })
  // ELK uses one ID space for nodes and edges. Keep RDF identifiers outside it.
  const ids = new Map(nodes.map((node, index) => [node.id, `n${index}`]))
  // Leave room beside a multiline path for short labels on parallel links.
  let labelWidth = 0, pathWidth = 0
  const outgoing = new Map<string, number>()
  for (const edge of edges) {
    outgoing.set(edge.source, (outgoing.get(edge.source) ?? 0) + 1)
    if (edge.labelLines) {
      for (const line of edge.labelLines) pathWidth = Math.max(pathWidth, line.length * 6 + 32)
    } else labelWidth = Math.max(labelWidth, (edge.label?.length ?? 0) * 6)
  }
  const crowded = [...outgoing.values()].some(count => count >= 4)
  const normalGap = compact && !crowded ? Math.min(110, Math.max(50, labelWidth)) : Math.min(200, Math.max(100, labelWidth + (crowded ? 48 : 32)))
  const horizontalGap = pathWidth && labelWidth ? pathWidth + normalGap + 16 : Math.max(pathWidth, normalGap)
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered', 'elk.direction': direction, 'elk.edgeRouting': 'POLYLINE',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX', 'elk.randomSeed': '1',
      'elk.padding': '[top=0,left=0,bottom=0,right=0]',
      'elk.spacing.nodeNode': compact ? '24' : '48', 'elk.spacing.componentComponent': compact ? '40' : '70',
      'elk.layered.spacing.nodeNodeBetweenLayers': direction === 'RIGHT' ? String(horizontalGap) : compact ? '58' : '74',
    },
    children: nodes.map((node) => ({ id: ids.get(node.id)!, width: node.width, height: node.height })),
    edges: edges.map((edge, index) => ({
      id: `e${index}`, sources: [ids.get(edge.source)!], targets: [ids.get(edge.target)!]
    })),
  }
  const result = await (await engine).layout(graph)
  const positioned = new Map(result.children?.map((node) => [node.id, node]))
  return nodes.map((node) => {
    const point = positioned.get(ids.get(node.id)!)!
    return { ...node, x: point.x!, y: point.y! }
  })
}

// A horizontal relation between two members of a hierarchy can order siblings
// without changing either one's level or enlarging the hierarchy's footprint.
function orderPeers(boxes: LayoutBox[], links: readonly Connection[]) {
  if (!links.length) return
  const rows: LayoutBox[][] = []
  let bottom = -Infinity
  for (const box of [...boxes].sort((a, b) => a.y - b.y)) {
    if (box.y >= bottom) { rows.push([]); bottom = -Infinity }
    rows[rows.length - 1].push(box)
    bottom = Math.max(bottom, box.y + box.height)
  }
  for (const row of rows) {
    const members = new Set(row.map((node) => node.id))
    const withinRow = links.filter((link) => members.has(link.source) && members.has(link.target))
    if (!withinRow.length) continue
    row.sort((a, b) => a.x - b.x)
    let x = row[0].x
    const gaps = row.slice(1).map((node, index) => node.x - row[index].x - row[index].width)
    const pending = new Set(row)
    let index = 0
    while (pending.size) {
      const available = [...pending].find((item) => !withinRow.some((link) => members.has(link.source) && link.target === item.id))
      // Conflicting preferences form a cycle. Keep ELK's order as a tie breaker.
      const item = available ?? pending.values().next().value!
      item.x = x
      x += item.width + (gaps[index++] ?? 0)
      pending.delete(item)
      members.delete(item.id)
    }
  }
}

// One-step views have a central class, its vertical hierarchy, and incoming
// and outgoing relations beside it. Placing the hierarchy as a single wide
// box pushes the side columns off-screen even when the corners are empty.
function focusLayout(focus: LayoutNode, nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], preferences: LayoutPreferences) {
  const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' } as const
  const sideOf = new Map<string, LayoutDirection>()
  const levels = new Map([[focus.id, 0]])
  const vertical = (side: LayoutDirection) => side === 'up' || side === 'down'
  for (const edge of edges) {
    if (edge.source === edge.target || edge.labelLines) return
    if (edge.source !== focus.id && edge.target !== focus.id) continue
    const direction = relationshipDirection(edge, preferences)
    const [id, side] = edge.source === focus.id ? [edge.target, direction] : [edge.source, opposite[direction]]
    if (!sideOf.has(id) || vertical(side) || (edge.property && preferences[edge.property] && !levels.has(id))) {
      sideOf.set(id, side)
    }
    if (vertical(side)) levels.set(id, side === 'up' ? -1 : 1)
  }

  // A promoted inherited declaration can attach to the visible parent.
  // Sort that parent's neighbors towards its end of the column.
  const order = new Map<string, number>()
  const gap = { left: 90, right: 90 }
  for (const edge of edges) {
    if (levels.has(edge.source) && levels.has(edge.target)) {
      if (edge.source !== focus.id && edge.target !== focus.id) return
      continue
    }
    const outgoing = levels.has(edge.source)
    const anchor = outgoing ? edge.source : edge.target
    const id = outgoing ? edge.target : edge.source
    const level = levels.get(anchor)
    if (level === undefined) return
    const direction = relationshipDirection(edge, preferences)
    const side = sideOf.get(id) ?? (outgoing ? direction : opposite[direction])
    if (side !== 'left' && side !== 'right') return
    sideOf.set(id, side)
    order.set(id, level)
    gap[side] = Math.max(gap[side], (edge.label?.length ?? 0) * 5.3 + (edge.cardinalityLabel ? 70 : 46))
  }
  if (nodes.some(n => n !== focus && !sideOf.has(n.id))) return

  const result: Record<string, Point> = { [focus.id]: { x: -focus.width / 2, y: -focus.height / 2 } }
  const members = (side: LayoutDirection) => nodes.filter(n => sideOf.get(n.id) === side)
  let extent = focus.height / 2
  for (const side of ['left', 'right'] as const) {
    const column = members(side).sort((a, b) => order.get(a.id)! - order.get(b.id)!)
    if (!column.length) continue
    const cardsHeight = column.reduce((sum, n) => sum + n.height, 0)
    const spacing = Math.max(24, Math.min(64, (520 - cardsHeight) / Math.max(1, column.length - 1)))
    const height = cardsHeight + (column.length - 1) * spacing
    extent = Math.max(extent, height / 2)
    const offset = focus.width / 2 + gap[side] + (members(opposite[side]).length ? 0 : 50)
    let y = -height / 2
    for (const n of column) {
      result[n.id] = { x: side === 'left' ? -offset - n.width : offset, y }
      y += n.height + spacing
    }
  }
  for (const side of ['up', 'down'] as const) {
    const row = members(side)
    if (!row.length) continue
    const width = row.reduce((sum, n) => sum + n.width, 0) + (row.length - 1) * 28
    const offset = row.length === 1 ? focus.height / 2 + 72 : Math.max(focus.height / 2 + 82, extent + 32)
    // Wide sibling rows form two columns beside an open vertical corridor.
    // All siblings remain on the same side of the focus.
    if (width > 550 && row.length >= 4) {
      let y = offset
      for (let i = 0; i < row.length; i += 2) {
        const pair = row.slice(i, i + 2)
        const height = Math.max(...pair.map(n => n.height))
        pair.forEach((n, index) => {
          result[n.id] = { x: index ? 100 : -100 - n.width, y: (side === 'up' ? -1 : 1) * (y + height / 2) - n.height / 2 }
        })
        y += height + 30
      }
      continue
    }
    let x = -width / 2
    for (const n of row) {
      result[n.id] = { x, y: side === 'up' ? -offset - n.height : offset }
      x += n.width + 28
    }
  }
  return result
}

/** Lay out vertical hierarchies first, then connect their bounding boxes horizontally. */
export async function layoutDiagram(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], preferences: LayoutPreferences = {},
  style: 'graph' | 'uml' = 'uml'): Promise<Record<string, Point>> {
  const focus = style === 'graph' && nodes.find(node => node.isCenter)
  if (focus) {
    const positions = focusLayout(focus, nodes, edges, preferences)
    if (positions) return positions
  }
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const adjacency = new Map(nodes.map((node) => [node.id, [] as string[]]))
  const vertical: Connection[] = [], horizontal: Connection[] = []
  for (const edge of edges) {
    if (edge.source === edge.target || !byId.has(edge.source) || !byId.has(edge.target)) continue
    const direction = relationshipDirection(edge, preferences)
    const reverse = direction === 'up' || direction === 'left'
    const connection = { source: reverse ? edge.target : edge.source, target: reverse ? edge.source : edge.target, label: edge.label, labelLines: edge.labelLines }
    if (direction === 'right' || direction === 'left') { horizontal.push(connection); continue }
    vertical.push(connection)
    adjacency.get(edge.source)!.push(edge.target)
    adjacency.get(edge.target)!.push(edge.source)
  }

  type Group = { id: string; nodes: LayoutNode[]; vertical: Connection[]; peers: Connection[] }
  const groupOf = new Map<string, Group>()
  const groups: Group[] = []
  for (const node of nodes) {
    if (groupOf.has(node.id)) continue
    const group: Group = { id: String(groups.length), nodes: [], vertical: [], peers: [] }
    const pending = [node.id]
    groupOf.set(node.id, group)
    while (pending.length) {
      const id = pending.pop()!
      group.nodes.push(byId.get(id)!)
      for (const neighbor of adjacency.get(id)!) if (!groupOf.has(neighbor)) {
        groupOf.set(neighbor, group)
        pending.push(neighbor)
      }
    }
    groups.push(group)
  }
  for (const edge of vertical) groupOf.get(edge.source)!.vertical.push(edge)
  const between: Connection[] = []
  for (const edge of horizontal) {
    const source = groupOf.get(edge.source)!, target = groupOf.get(edge.target)!
    if (source === target) source.peers.push(edge)
    else between.push({ ...edge, source: source.id, target: target.id })
  }
  const components = await Promise.all(groups.map(async (group) => {
    const boxes = group.nodes.length === 1 ? [{ ...group.nodes[0], x: 0, y: 0 }] : await layered(group.nodes, group.vertical, 'DOWN', style === 'graph')
    orderPeers(boxes, group.peers)
    return { id: group.id, width: Math.max(...boxes.map((b) => b.x + b.width)), height: Math.max(...boxes.map((b) => b.y + b.height)), boxes }
  }))
  const origins = components.length > 1 ? await layered(components, between, 'RIGHT', style === 'graph') : components.map((c) => ({ ...c, x: 0, y: 0 }))
  return Object.fromEntries(origins.flatMap((origin) => origin.boxes.map((box) =>
    [box.id, { x: origin.x + box.x, y: origin.y + box.y }]
  )))
}
