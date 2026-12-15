import type { LayoutBox, LayoutEdge, Point } from './diagram-layout'
import { relationshipDirection, type LayoutPreferences } from './relationship-preferences'

type Side = 'north' | 'east' | 'south' | 'west'
type Rect = { left: number; top: number; right: number; bottom: number; id?: string }
type Port = { box: LayoutBox; side: Side; opposite: number; index: number; count: number }
export interface RoutedEdge { path: string; label: Point; cardinality?: Point }
export const LABEL_LINE_HEIGHT = 14

const clearance = 8
const stub = 16
const normals: Record<Side, Point> = { north: { x: 0, y: -1 }, east: { x: 1, y: 0 }, south: { x: 0, y: 1 }, west: { x: -1, y: 0 } }
const center = (b: LayoutBox) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
const length = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

function simplify(points: readonly Point[]): Point[] {
  const result: Point[] = []
  for (const point of points) {
    const b = result[result.length - 1], a = result[result.length - 2]
    if (b && b.x === point.x && b.y === point.y) continue
    if (a && ((a.x === b.x && b.x === point.x) || (a.y === b.y && b.y === point.y))) result.pop()
    result.push(point)
  }
  return result
}

function hits(a: Point, b: Point, obstacles: readonly Rect[]) {
  if (a.y === b.y) return obstacles.some((r) => a.y > r.top && a.y < r.bottom && Math.min(a.x, b.x) < r.right && Math.max(a.x, b.x) > r.left)
  return obstacles.some((r) => a.x > r.left && a.x < r.right && Math.min(a.y, b.y) < r.bottom && Math.max(a.y, b.y) > r.top)
}

/** A rectilinear visibility grid for routes that cannot use a direct dogleg. */
function avoidObstacles(start: Point, end: Point, obstacles: readonly Rect[]): Point[] | undefined {
  const unique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b)
  const xs = unique([start.x, end.x, ...obstacles.flatMap((r) => [r.left, r.right])])
  const ys = unique([start.y, end.y, ...obstacles.flatMap((r) => [r.top, r.bottom])])
  const cols = xs.length
  const ix = new Map(xs.map((x, i) => [x, i])), iy = new Map(ys.map((y, i) => [y, i]))
  const index = (point: Point) => iy.get(point.y)! * cols + ix.get(point.x)!
  const point = (index: number) => ({ x: xs[index % cols], y: ys[Math.floor(index / cols)] })
  // Mark the horizontal and vertical steps entering each obstacle's interior.
  const blocked = new Uint8Array(cols * ys.length)
  for (const r of obstacles) {
    const left = ix.get(r.left)!, right = ix.get(r.right)!, top = iy.get(r.top)!, bottom = iy.get(r.bottom)!
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const i = y * cols + x
        if (x < right && y > top && y < bottom) blocked[i] |= 1
        if (y < bottom && x > left && x < right) blocked[i] |= 2
      }
    }
  }
  const first = index(start), last = index(end)
  const parents = new Int32Array(blocked.length).fill(-1)
  const queue = [first]
  parents[first] = first
  const visit = (from: number, to: number) => {
    if (parents[to] !== -1) return
    parents[to] = from
    queue.push(to)
  }
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]
    if (current === last) {
      const reversed = [end]
      let previous = current
      while (previous !== first) {
        previous = parents[previous]
        reversed.push(point(previous))
      }
      return reversed.reverse()
    }
    const x = current % cols
    if (x + 1 < cols && !(blocked[current] & 1)) visit(current, current + 1)
    if (x > 0 && !(blocked[current - 1] & 1)) visit(current, current - 1)
    if (current + cols < blocked.length && !(blocked[current] & 2)) visit(current, current + cols)
    if (current >= cols && !(blocked[current - cols] & 2)) visit(current, current - cols)
  }
}

function portPoint({ box, side, index, count }: Port) {
  const horizontal = side === 'west' || side === 'east'
  const span = horizontal ? box.height : box.width
  const offset = (index - (count - 1) / 2) * Math.min(20, span / (count + 1))
  const normal = normals[side], c = center(box)
  const boundary = { x: c.x + normal.x * box.width / 2 + (horizontal ? 0 : offset), y: c.y + normal.y * box.height / 2 + (horizontal ? offset : 0) }
  // Several edges can dock off-center on the same side of an individual.
  const scale = box.shape === 'ellipse' ? Math.sqrt(1 - (2 * offset / span) ** 2) : 1
  const point = { x: boundary.x + normal.x * box.width / 2 * (scale - 1), y: boundary.y + normal.y * box.height / 2 * (scale - 1) }
  return { point, lead: { x: boundary.x + normal.x * stub, y: boundary.y + normal.y * stub } }
}

const xy = (p: Point) => `${p.x},${p.y}`

/** A smooth connection between the same allocated ports used by the obstacle router. */
function graphCurve(source: Port, target: Port, obstacles: readonly (Rect & { id: string })[]) {
  if (source.box === target.box) return
  const a = portPoint(source).point, b = portPoint(target).point
  const normal = normals[source.side]
  const gap = (b.x - a.x) * normal.x + (b.y - a.y) * normal.y
  if (gap <= 0) return
  const reach = Math.min(gap / 2, 100)
  const c = { x: a.x + normal.x * reach, y: a.y + normal.y * reach }
  const d = { x: b.x - normal.x * reach, y: b.y - normal.y * reach }
  const points: Point[] = [a]
  const steps = a.x === b.x || a.y === b.y ? 1 : 12
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t
    const p = { x: u ** 3 * a.x + 3 * u ** 2 * t * c.x + 3 * u * t ** 2 * d.x + t ** 3 * b.x,
      y: u ** 3 * a.y + 3 * u ** 2 * t * c.y + 3 * u * t ** 2 * d.y + t ** 3 * b.y }
    // Both coordinates are monotone, so these bounds contain the entire
    // subcurve. If it approaches a third node, use its routed detour instead.
    const prev = points[i - 1]
    const bounds = { left: Math.min(prev.x, p.x), right: Math.max(prev.x, p.x),
      top: Math.min(prev.y, p.y), bottom: Math.max(prev.y, p.y) }
    if (obstacles.some(r => r.id !== source.box.id && r.id !== target.box.id && overlaps(r, bounds))) return
    points.push(p)
  }
  return { points, path: `M${xy(a)} C${xy(c)} ${xy(d)} ${xy(b)}` }
}

function route(source: Port, target: Port, obstacles: readonly Rect[]) {
  const a = portPoint(source), b = portPoint(target)
  const start = a.lead, end = b.lead
  const midX = (start.x + end.x) / 2, midY = (start.y + end.y) / 2
  const across = [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end]
  const down = [start, { x: start.x, y: midY }, { x: end.x, y: midY }, end]
  const candidates = source.side === 'east' || source.side === 'west' ? [across, down] : [down, across]
  candidates.push([start, { x: start.x, y: end.y }, end], [start, { x: end.x, y: start.y }, end])
  const clear = candidates.find((candidate) => candidate.every((p, i) => i === 0 || !hits(candidate[i - 1], p, obstacles)))
  if (clear) return simplify([a.point, ...clear, b.point])

  // Search the local corridor first. A large card can force a detour beyond
  // the corridor, so verify that path against all boxes before accepting it.
  const corridor = { left: Math.min(start.x, end.x) - 48, right: Math.max(start.x, end.x) + 48,
    top: Math.min(start.y, end.y) - 48, bottom: Math.max(start.y, end.y) + 48 }
  const nearby = obstacles.filter(rect => overlaps(rect, corridor))
  const detour = avoidObstacles(start, end, nearby)
  if (detour && detour.every((p, i) => i === 0 || !hits(detour[i - 1], p, obstacles))) {
    return simplify([a.point, ...detour, b.point])
  }
  // Overlapping cards can enclose a port entirely. Keep its edge attached
  // while the drag moves the card back into free space.
  const path = detour && nearby.length < obstacles.length ? avoidObstacles(start, end, obstacles) : undefined
  return simplify([a.point, ...(path ?? candidates[0]), b.point])
}

function overlaps(a: Rect, b: Rect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

// On a wide hierarchy, join the two columns to one vertical line. Keep each
// label on its own horizontal branch. Dragging a node into this corridor
// automatically falls back to the obstacle router.
function hierarchyBranch(source: Port, target: Port, obstacles: Rect[]) {
  const [hub, leaf] = source.box.isCenter ? [source, target] : [target, source]
  if (!hub.box.isCenter || hub.count < 4 || leaf.count !== 1 || (hub.side !== 'north' && hub.side !== 'south')) return
  const trunk = portPoint({ ...hub, count: 1, index: 0 }).point
  const side = center(leaf.box).x < trunk.x ? 'east' : 'west'
  const end = portPoint({ ...leaf, side }).point
  if (Math.abs(end.x - trunk.x) < 90) return
  const joint = { x: trunk.x, y: end.y }
  const others = obstacles.filter(r => r.id !== hub.box.id && r.id !== leaf.box.id)
  if (hits(trunk, joint, others) || hits(joint, end, others)) return
  const points = hub === source ? [trunk, joint, end] : [end, joint, trunk]
  return { path: `M${xy(points[0])} L${xy(joint)} L${xy(points[2])}`, points: [joint, end] }
}

function positionLabel(points: readonly Point[], text: string, obstacles: Rect[],
  { nearTarget, lines, shared }: { nearTarget?: boolean; lines?: string[]; shared?: boolean } = {}) {
  const width = lines ? Math.max(...lines.map(line => line.length)) * 6 + 12 : Math.min(174, text.length * 6 + 12)
  const height = (lines?.length ?? 1) * LABEL_LINE_HEIGHT + 4
  const target = points[points.length - 1]
  const dx = target.x - points[0].x
  const inset = width / 2 + clearance + 2
  // Keep the far end of a shared horizontal gap free for shorter labels.
  const preferredX = shared ? points[0].x + Math.sign(dx) * Math.min(Math.abs(dx) / 2, inset) : points[0].x + dx / 2
  let best: { score: number; point: Point; rect: Rect } | undefined
  const consider = (point: Point, placement: number) => {
    const rect = { left: point.x - width / 2, right: point.x + width / 2, top: point.y - height / 2, bottom: point.y + height / 2 }
    // A card covers the text completely. Avoid cards even when this leaves
    // less room to separate neighboring labels on a dense diagram.
    const collisions = obstacles.reduce((n, r) => overlaps(rect, r) ? n + (r.id ? obstacles.length : 1) : n, 0)
    const score = collisions * 10000 + placement
    if (!best || score < best.score) best = { score, rect, point }
    return collisions
  }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const horizontal = a.y === b.y
    const fractions = [0.5, 0.3, 0.7]
    if (!nearTarget && a.x !== b.x && Math.abs(dx) > 2 * inset) {
      for (const x of [points[0].x + Math.sign(dx) * inset, target.x - Math.sign(dx) * inset]) {
        const fraction = (x - a.x) / (b.x - a.x)
        if (fraction > 0 && fraction < 1) fractions.push(fraction)
      }
    }
    if (nearTarget && b === target) fractions.push(Math.max(0, 1 - 30 / Math.max(1, Math.hypot(b.x - a.x, b.y - a.y))))
    for (const fraction of fractions) {
      const point = { x: a.x + fraction * (b.x - a.x), y: a.y + fraction * (b.y - a.y) }
      const placement = nearTarget ? Math.abs(Math.hypot(point.x - target.x, point.y - target.y) - 30)
        : lines ? Math.abs(point.x - preferredX) + Math.abs(point.y - (points[0].y + target.y) / 2)
        : shared && Math.abs(dx) > 2 * inset ? Math.abs(point.x - target.x) + Math.abs(point.y - target.y)
        : Math.abs(fraction - 0.5) * 12 - Math.min(250, length(a, b)) - (horizontal ? 16 : 0)
      if (consider(point, placement)) {
        // A label may no longer fit between two hand-positioned cards.
        // Try either side of the line before accepting an overlap.
        for (const sign of [-1, 1]) {
          consider({ x: point.x, y: point.y + sign * (height / 2 + 6) }, placement + 300)
          if (lines) consider({ x: point.x + sign * (width / 2 + 6), y: point.y }, placement + 300)
        }
      }
    }
  }
  if (!best) return points[0]
  if (text) obstacles.push(best.rect)
  return best.point
}

/** Allocate ports and route against current rectangles, including previously unrelated dragged obstacles. */
export function routeDiagramEdges(boxes: readonly LayoutBox[], edges: readonly LayoutEdge[], preferences: LayoutPreferences = {},
  style: 'graph' | 'uml' = 'uml'): Record<string, RoutedEdge> {
  const byId = new Map(boxes.map((box) => [box.id, box]))
  const obstacles = boxes.map((b) => ({ id: b.id, left: b.x - clearance, top: b.y - clearance, right: b.x + b.width + clearance, bottom: b.y + b.height + clearance }))
  const labelObstacles: Rect[] = [...obstacles]
  const ports = new Map<LayoutBox, Partial<Record<Side, Port[]>>>()
  function port(box: LayoutBox, side: Side, opposite: number) {
    const result = { box, side, opposite, index: 0, count: 1 }
    const sides = ports.get(box) ?? {}
    ports.set(box, sides)
    const list = sides[side] ??= []
    list.push(result)
    return result
  }
  const connections = edges.flatMap((edge) => {
    const a = byId.get(edge.source), b = byId.get(edge.target)
    if (!a || !b) return []
    const from = center(a), to = center(b)
    if (a === b) return [{ edge, source: port(a, 'east', from.y), target: port(b, 'north', to.x) }]
    const dx = to.x - from.x, dy = to.y - from.y
    const roomX = Math.abs(dx) - (a.width + b.width) / 2, roomY = Math.abs(dy) - (a.height + b.height) / 2
    const direction = relationshipDirection(edge, preferences)
    const preferX = direction === 'right' || direction === 'left'
    const horizontal = preferX ? roomX > 2 * stub || roomX >= roomY : roomY < 2 * stub && roomX > roomY
    const source = horizontal ? port(a, dx >= 0 ? 'east' : 'west', to.y) : port(a, dy >= 0 ? 'south' : 'north', to.x)
    const target = horizontal ? port(b, dx >= 0 ? 'west' : 'east', from.y) : port(b, dy >= 0 ? 'north' : 'south', from.x)
    return [{ edge, source, target }]
  })
  for (const sides of ports.values()) for (const list of Object.values(sides)) {
    list.sort((a, b) => a.opposite - b.opposite)
    list.forEach((port, i) => { port.index = i; port.count = list.length })
  }
  // Reserve space for the tall path descriptions before placing short labels.
  connections.sort((a, b) => (b.edge.labelLines?.length ?? 0) - (a.edge.labelLines?.length ?? 0))
  return Object.fromEntries(connections.map(({ edge, source, target }) => {
    const branch = style === 'graph' && (edge.kind === 'subClassOf' || edge.kind === 'instanceOf')
      ? hierarchyBranch(source, target, obstacles) : undefined
    const curve = branch ?? (style === 'graph' ? graphCurve(source, target, obstacles) : undefined)
    const points = curve?.points ?? route(source, target, obstacles)
    const path = curve?.path ?? points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xy(p)}`).join(' ')
    const cardinality = edge.cardinalityLabel ? positionLabel(points, edge.cardinalityLabel, labelObstacles, { nearTarget: true }) : undefined
    // On a fan of incoming links the free space is at the source end.
    const reverse = !branch && target.count > source.count && !edge.labelLines
    const label = positionLabel(reverse ? [...points].reverse() : points, edge.label ?? '', labelObstacles,
      { lines: edge.labelLines, shared: !branch && (reverse ? target : source).count > 1 })
    return [edge.id, { path, label, cardinality }]
  }))
}
