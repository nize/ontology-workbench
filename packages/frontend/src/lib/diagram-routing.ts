import type { LayoutBox, LayoutEdge, Point, Size } from './diagram-layout'
import { relationshipDirection, type LayoutPreferences } from './relationship-preferences'

type Side = 'north' | 'east' | 'south' | 'west'
type Rect = { left: number; top: number; right: number; bottom: number }
type Card = Rect & { id: string }
type Port = { box: LayoutBox; side: Side; slope: number; order: number; index: number; count: number }
/** A start point, then two control points and an end point for every Bézier piece. */
type Curve = Point[]
/**
 * The path runs in reading direction: `text` names the link from the path's start to its end.
 * The area covers the line and everything written on it.
 */
export interface RoutedEdge {
  path: string; text: string; reversed: boolean; label: Point; cardinality?: Point; sourceCardinality?: Point; area: Point & Size
}
export const LABEL_LINE_HEIGHT = 14
/** The space that a label takes up on its line. Names stay on one line, however long they are. */
export const labelWidth = ({ labelLines }: LayoutEdge, text = '') =>
  labelLines ? Math.max(...labelLines.map(l => l.length)) * 6 + 12 : text.length * 5.4 + 8

const clearance = 8
const stub = 16
const normals: Record<Side, Point> = { north: { x: 0, y: -1 }, east: { x: 1, y: 0 }, south: { x: 0, y: 1 }, west: { x: -1, y: 0 } }
const center = (b: LayoutBox) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const step = (p: Point, towards: Point, length: number) => ({ x: p.x + towards.x * length, y: p.y + towards.y * length })
const outline = (b: LayoutBox, margin = 0): Card =>
  ({ id: b.id, left: b.x - margin, top: b.y - margin, right: b.x + b.width + margin, bottom: b.y + b.height + margin })
const overlaps = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
/** How much of the first rectangle the second one covers. */
const coverage = (a: Rect, b: Rect) => overlaps(a, b) ? (Math.min(a.right, b.right) - Math.max(a.left, b.left))
  * (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) / (a.right - a.left) / (a.bottom - a.top) : 0
function boundsOf(points: readonly Point[], margin = 0): Rect {
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  return { left: Math.min(...xs) - margin, right: Math.max(...xs) + margin, top: Math.min(...ys) - margin, bottom: Math.max(...ys) + margin }
}

/** Whether a segment enters a rectangle. Following its border is allowed. */
function hits(a: Point, b: Point, r: Rect) {
  if (Math.max(a.x, b.x) <= r.left || Math.min(a.x, b.x) >= r.right || Math.max(a.y, b.y) <= r.top || Math.min(a.y, b.y) >= r.bottom) return false
  let from = 0, to = 1
  const clip = (start: number, delta: number, low: number, high: number) => {
    if (!delta) return
    from = Math.max(from, Math.min((low - start) / delta, (high - start) / delta))
    to = Math.min(to, Math.max((low - start) / delta, (high - start) / delta))
  }
  clip(a.x, b.x - a.x, r.left, r.right)
  clip(a.y, b.y - a.y, r.top, r.bottom)
  return to - from > 1e-6
}
const lengthOf = (line: readonly Point[]) => line.reduce((sum, p, i) => i ? sum + distance(line[i - 1], p) : 0, 0)
const isClear = (line: readonly Point[], rects: readonly Rect[]) =>
  !rects.some(r => line.some((p, i) => i > 0 && hits(line[i - 1], p, r)))

function trace(curve: Curve): Point[] {
  const line = [curve[0]]
  for (let i = 1; i < curve.length; i += 3) {
    const a = curve[i - 1], c = curve[i], d = curve[i + 1], b = curve[i + 2]
    for (let n = 1; n <= 12; n++) {
      const t = n / 12, u = 1 - t
      line.push({ x: u ** 3 * a.x + 3 * u ** 2 * t * c.x + 3 * u * t ** 2 * d.x + t ** 3 * b.x,
        y: u ** 3 * a.y + 3 * u ** 2 * t * c.y + 3 * u * t ** 2 * d.y + t ** 3 * b.y })
    }
  }
  return line
}

function portPoint({ box, side, index, count }: Pick<Port, 'box' | 'side' | 'index' | 'count'>): Point {
  const horizontal = side === 'west' || side === 'east'
  const span = horizontal ? box.height : box.width
  const offset = (index - (count - 1) / 2) * Math.min(20, span / (count + 1))
  const normal = normals[side], c = center(box)
  // Several edges can dock off-center on the same side of an individual.
  const scale = box.shape === 'ellipse' ? Math.sqrt(1 - (2 * offset / span) ** 2) : 1
  return { x: c.x + normal.x * box.width / 2 * scale + (horizontal ? 0 : offset),
    y: c.y + normal.y * box.height / 2 * scale + (horizontal ? offset : 0) }
}

/** One smooth piece between two sides: an S between facing sides, a quarter turn, or a bow along one side. */
function bend(a: Point, b: Point, from: Point, to: Point, depth: number): Curve | undefined {
  const ahead = (b.x - a.x) * from.x + (b.y - a.y) * from.y
  const behind = (a.x - b.x) * to.x + (a.y - b.y) * to.y
  const turn = from.x * to.x + from.y * to.y
  if (turn < 0) {
    // A steep S needs rounder ends.
    const across = Math.abs((b.x - a.x) * from.y + (b.y - a.y) * from.x)
    const reach = Math.min(Math.max(ahead / 2, Math.min(across / 4, ahead * 0.8)), 100)
    return ahead > 0 ? [a, step(a, from, reach), step(b, to, reach), b] : undefined
  }
  if (turn > 0) return [a, step(a, from, (Math.max(0, ahead) + depth) / 0.75), step(b, to, (Math.max(0, behind) + depth) / 0.75), b]
  // Leave and arrive straight, also when a port is a little past the other card's edge.
  return Math.min(ahead, behind) > -stub ? [a, step(a, from, Math.max(stub * 1.5, ahead * 0.6)), step(b, to, Math.max(stub * 1.5, behind * 0.6)), b] : undefined
}

/** The shortest way around the given cards, turning only at their corners. */
function shortestPath(start: Point, end: Point, cards: readonly Rect[]): Point[] | undefined {
  const points = [start, end, ...cards.flatMap(r => [
    { x: r.left, y: r.top }, { x: r.right, y: r.top }, { x: r.right, y: r.bottom }, { x: r.left, y: r.bottom }])]
  const length = points.map((_, i) => i ? Infinity : 0)
  const previous: number[] = []
  const open = new Set(points.keys())
  while (open.size) {
    let at = 1
    for (const i of open) if (length[i] < length[at]) at = i
    if (length[at] === Infinity) return
    if (at === 1) {
      const path = [end]
      while (at) { at = previous[at]; path.push(points[at]) }
      return path.reverse()
    }
    open.delete(at)
    for (const i of open) {
      // Prefer a slightly longer way with fewer turns.
      const total = length[at] + distance(points[at], points[i]) + 12
      if (total < length[i] && !cards.some(card => hits(points[at], points[i], card))) {
        length[i] = total
        previous[i] = at
      }
    }
  }
}

/** Find a way around the cards that are actually in the way. Enclosed ports have none. */
function detour(start: Point, end: Point, cards: readonly Rect[]) {
  const near: Rect[] = []
  for (;;) {
    const path = shortestPath(start, end, near)
    const blocking = path ? cards.filter(card => !near.includes(card) && !isClear(path, [card])) : []
    if (!blocking.length) return path
    near.push(...blocking)
  }
}

/** A curve through every point. Pieces that would touch a card are pulled closer to the straight line. */
function spline(points: readonly Point[], from: Point, to: Point, cards: readonly Rect[]): Curve {
  const tangents = points.map((p, i) => {
    if (!i) return from
    if (i === points.length - 1) return { x: -to.x, y: -to.y }
    const before = distance(points[i - 1], p) || 1, after = distance(p, points[i + 1]) || 1
    const x = (p.x - points[i - 1].x) / before + (points[i + 1].x - p.x) / after
    const y = (p.y - points[i - 1].y) / before + (points[i + 1].y - p.y) / after
    const size = Math.hypot(x, y) || 1
    return { x: x / size, y: y / size }
  })
  const curve = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    let piece: Curve = []
    for (const tension of [0.4, 0.25, 0.1, 0.02]) {
      const reach = distance(a, b) * tension
      piece = [a, step(a, tangents[i - 1], reach), step(b, tangents[i], -reach), b]
      if (isClear(trace(piece), cards)) break
    }
    curve.push(...piece.slice(1))
  }
  return curve
}

const corners: [Side, Side][] = [['east', 'north'], ['east', 'south'], ['west', 'north'], ['west', 'south']]

/** The corner for another loop around those already there: where cards hide the least of it, and the fewest lines lean towards it. */
function chooseCorner(box: LayoutBox, loops: readonly [Side, Side][], ports: Partial<Record<Side, readonly Port[]>>, cards: readonly Card[]) {
  const others = cards.filter(card => card.id !== box.id)
  const flaws = corners.map(corner => {
    const [x, y] = corner, inner = loops.filter(l => l === corner).length
    const ends = [{ side: x, first: y === 'north' }, { side: y, first: x === 'west' }].map(end => ({ ...end, lines: ports[end.side] ?? [] }))
    const [source, target] = ends.map(({ side, first, lines }) =>
      ({ box, side, slope: 0, order: 0, index: first ? inner : lines.length - inner, count: lines.length + 1 }))
    const hidden = trace(loopCurve(source, target)).filter(p => others.some(o => p.x > o.left && p.x < o.right && p.y > o.top && p.y < o.bottom))
    const leaning = ends.flatMap(({ first, lines }) => lines.filter(l => Number.isFinite(l.slope) && (first ? -l.slope : l.slope) > 0.5))
    return hidden.length + leaning.length
  })
  return corners[flaws.indexOf(Math.min(...flaws))]
}

/** Around a corner of the card. Loops at the same corner run around each other. */
function loopCurve(source: Port, target: Port): Curve {
  const { box, side, index, count } = source, c = center(box)
  const away = 20 + 14 * (target.side === 'north' ? index : count - 1 - index)
  const corner = { x: c.x + normals[side].x * (box.width / 2 + away), y: c.y + normals[target.side].y * (box.height / 2 + away) }
  return spline([portPoint(source), corner, portPoint(target)], normals[side], normals[target.side], [])
}

function curveBetween(source: Port, target: Port, cards: readonly Card[]): Curve {
  if (source.box === target.box) return loopCurve(source, target)
  const a = portPoint(source), b = portPoint(target)
  const from = normals[source.side], to = normals[target.side]
  const others = cards.filter(card => card.id !== source.box.id && card.id !== target.box.id)
  for (const depth of source.side === target.side ? bowDepths : [0]) {
    const curve = bend(a, b, from, to, depth)
    if (curve && isClear(trace(curve), others)) return curve
  }
  const path = detour(step(a, from, stub), step(b, to, stub), cards)
  // Overlapping cards can enclose a port entirely. Keep its edge attached
  // while the drag moves the card back into free space.
  if (!path) return bend(a, b, from, to, bowDepths[0]) ?? spline([a, b], from, to, [])
  // The line starts inside the margin of its own cards, but must not cross their content.
  const obstacles = [...others, outline(source.box), outline(target.box)]
  const direct = spline([a, ...path.slice(1, -1), b], from, to, obstacles)
  return isClear(trace(direct), obstacles) ? direct : spline([a, ...path, b], from, to, obstacles)
}

const bowDepths = [36, 72, 120]
const opposite: Record<Side, Side> = { north: 'south', south: 'north', east: 'west', west: 'east' }

/** Choose the sides that give a short, gentle and unobstructed connection. */
function chooseSides(a: LayoutBox, b: LayoutBox, preferX: boolean, cards: readonly Card[]): [Side, Side] {
  const from = center(a), to = center(b)
  const dx = to.x - from.x, dy = to.y - from.y
  const roomX = Math.abs(dx) - (a.width + b.width) / 2, roomY = Math.abs(dy) - (a.height + b.height) / 2
  const x: Side = dx >= 0 ? 'east' : 'west', y: Side = dy >= 0 ? 'south' : 'north'
  const horizontal = preferX ? roomX > 2 * stub || roomX >= roomY : roomY < 2 * stub && roomX > roomY
  const fallback: [Side, Side] = horizontal ? [x, opposite[x]] : [y, opposite[y]]
  const options: { sides: [Side, Side]; cost: number; depth?: number }[] = []
  // A steep S is hard to follow. Leave through another side instead.
  if (roomX > 0) options.push({ sides: [x, opposite[x]], cost: (horizontal ? 0 : 60) + 30 * Math.max(0, Math.abs(dy) / roomX - 2) })
  if (roomY > 0) options.push({ sides: [y, opposite[y]], cost: (horizontal ? 60 : 0) + 30 * Math.max(0, Math.abs(dx) / roomY - 2) })
  // A quarter turn needs some space in both directions.
  const tight = Math.abs(dx) - Math.max(a.width, b.width) / 2 < 2 * stub || Math.abs(dy) - Math.max(a.height, b.height) / 2 < 2 * stub
  options.push({ sides: [x, opposite[y]], cost: tight ? 150 : 70 }, { sides: [y, opposite[x]], cost: tight ? 150 : 70 })
  for (const depth of bowDepths) {
    if (roomX <= 0) for (const side of ['east', 'west'] as const) options.push({ sides: [side, side], cost: 110 + depth, depth })
    if (roomY <= 0) for (const side of ['south', 'north'] as const) options.push({ sides: [side, side], cost: 110 + depth, depth })
  }
  const at = (box: LayoutBox, side: Side) => portPoint({ box, side, index: 0, count: 1 })
  const direct = options.flatMap(({ sides, cost, depth = 0 }) => {
    const curve = bend(at(a, sides[0]), at(b, sides[1]), normals[sides[0]], normals[sides[1]], depth)
    if (!curve) return []
    const line = trace(curve)
    return [{ sides, line, cost: cost + lengthOf(line) }]
  }).sort((p, q) => p.cost - q.cost).find(({ line }) => {
    const bounds = boundsOf(line)
    return isClear(line, cards.filter(card => card.id !== a.id && card.id !== b.id && overlaps(bounds, card)))
  })
  if (direct) return direct.sides
  // Something is in the way of every direct curve. Take the sides with the shortest way around.
  let best = { sides: fallback, length: Infinity }
  for (const { sides, depth } of options) {
    if (depth && depth !== bowDepths[0]) continue
    const path = detour(step(at(a, sides[0]), normals[sides[0]], stub), step(at(b, sides[1]), normals[sides[1]], stub), cards)
    const length = path ? lengthOf(path) + 30 * path.length : Infinity
    if (length < best.length) best = { sides, length }
  }
  return best.sides
}

/** Four or more subclasses beside the space below (or above) their superclass share one line. */
function findTrunks(byId: ReadonlyMap<string, { box: LayoutBox }>, edges: readonly LayoutEdge[]) {
  const rows = new Map<string, { edge: LayoutEdge; hub: LayoutBox; hubSide: Side; leafSide: Side }[]>()
  for (const edge of edges) {
    const a = byId.get(edge.source)?.box, b = byId.get(edge.target)?.box
    if (!a || !b || a === b || (edge.kind !== 'subClassOf' && edge.kind !== 'instanceOf')) continue
    for (const [hub, leaf] of [[b, a], [a, b]]) {
      const hubSide = leaf.y >= hub.y + hub.height + stub ? 'south' : leaf.y + leaf.height <= hub.y - stub ? 'north' : undefined
      const dx = center(leaf).x - center(hub).x
      if (!hubSide || Math.abs(dx) < leaf.width / 2 + 90) continue
      const key = `${hubSide} ${hub.id}`
      rows.set(key, [...rows.get(key) ?? [], { edge, hub, hubSide, leafSide: dx > 0 ? 'west' : 'east' }])
    }
  }
  return new Map([...rows.values()].filter(row => row.length >= 4).sort((a, b) => a.length - b.length).flatMap(row => row.map(r => [r.edge.id, r])))
}

/** Follow the shared line, then turn to the subclass. Its label has the last part to itself. */
function trunkCurve(hub: Port, leaf: Port, cards: readonly Card[]): Curve | undefined {
  const start = portPoint(hub), end = portPoint(leaf), joint = { x: start.x, y: end.y }
  if (!isClear([start, joint, end], cards.filter(card => card.id !== hub.box.id && card.id !== leaf.box.id))) return
  const down = normals[hub.side], out = normals[opposite[leaf.side]]
  const turn = Math.min(28, distance(start, joint) / 2, distance(joint, end) / 2)
  const before = step(joint, down, -turn), after = step(joint, out, turn)
  return [start, start, before, before, step(before, down, turn * 0.6), step(after, out, -turn * 0.6), after, after, end, end]
}

interface Line { line: Point[]; bounds: Rect }
interface Surroundings { cards: readonly Rect[]; lines: ReadonlyMap<string, Line> }
interface Spot { score: number; point: Point; rect: Rect; crossed?: number }
/** The spots where a label can go, best first, with the area around all of them and the lines of other links in there. */
interface Label { spots: Spot[]; area: Rect; lines: Line[] }

/** Find spots on a line and beside it, in the given part of it. Where a card would hide a label, they cost far more than anything else. */
function findSpots(id: string, line: readonly Point[], width: number, height: number, preferred: number, { cards, lines }: Surroundings,
  [from, to] = [0, 1]): Label {
  const lengths = [0]
  for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + distance(line[i - 1], line[i]))
  const total = lengths[lengths.length - 1]
  const at = (fraction: number) => {
    const length = fraction * total
    const i = Math.max(1, lengths.findIndex(l => l >= length))
    const t = (length - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1)
    return { fraction, x: line[i - 1].x + t * (line[i].x - line[i - 1].x), y: line[i - 1].y + t * (line[i].y - line[i - 1].y) }
  }
  const points = [preferred, 0.5, 0.44, 0.56, 0.38, 0.62, 0.32, 0.68, 0.26, 0.74, 0.2, 0.8, 0.14, 0.86].filter(f => f >= from && f <= to).map(at)
  const { left, right, top, bottom } = boundsOf(points, 5)
  const area = { left: left - width, right: right + width, top: top - height, bottom: bottom + height }
  const tips = [line[0], line[line.length - 1]], nearCards = cards.filter(card => overlaps(area, card))
  const spots: Spot[] = []
  for (const p of points) {
    for (const [x, y, aside] of [[0, 0, 0], [0, -1, 1], [0, 1, 1], [-1, 0, 1], [1, 0, 1]]) {
      const point = { x: p.x + x * (width / 2 + 5), y: p.y + y * (height / 2 + 5) }
      const rect = { left: point.x - width / 2, right: point.x + width / 2, top: point.y - height / 2, bottom: point.y + height / 2 }
      // A label beside its line is easily taken for a neighboring line's.
      let score = 90 * Math.abs(p.fraction - preferred) + 170 * aside
      for (const card of nearCards) {
        const hidden = coverage(rect, card)
        // Between close cards, the middle is better than being cut off on one side.
        if (hidden) score += 500 + 4500 * hidden * (1 + hidden)
      }
      for (const tip of tips) if (tip.x > rect.left - 6 && tip.x < rect.right + 6 && tip.y > rect.top - 4 && tip.y < rect.bottom + 4) score += 120
      spots.push({ score, point, rect })
    }
  }
  spots.sort((a, b) => a.score - b.score)
  return { spots, area, lines: [...lines].flatMap(([other, l]) => other !== id && overlaps(area, l.bounds) ? [l] : []) }
}

/** Choose a spot for every label, so that they cover neither each other nor, where possible, other lines. */
function placeLabels(labels: readonly Label[]): Spot[] {
  const near = labels.map((a, i) => labels.flatMap((b, k) => k !== i && overlaps(a.area, b.area) ? [k] : []))
  let chosen: Spot[] = []
  const inTheWay = (i: number, { rect }: Spot) => near[i].filter(k => chosen[k] && overlaps(chosen[k].rect, rect))
  const scoreOf = (i: number, spot: Spot) => {
    const core = { left: spot.rect.left + 5, right: spot.rect.right - 5, top: spot.rect.top + 3, bottom: spot.rect.bottom - 3 }
    spot.crossed ??= labels[i].lines.filter(({ line, bounds }) => overlaps(core, bounds) && !isClear(line, [core])).length
    return spot.score + 40 * spot.crossed
  }
  const choose = (i: number) => {
    let best = labels[i].spots[0], least = Infinity
    for (const spot of labels[i].spots) {
      if (spot.score >= least) break
      const cost = scoreOf(i, spot) + 500 * inTheWay(i, spot).length
      if (cost < least) { best = spot; least = cost }
    }
    chosen[i] = best
  }
  // The second time, every label knows about all others.
  for (let pass = 0; pass < 2; pass++) labels.forEach((_, i) => choose(i))
  // An overlap between two labels of the same group counts once.
  const costOf = (group: ReadonlySet<number>) => [...group].reduce((sum, i) =>
    sum + scoreOf(i, chosen[i]) + inTheWay(i, chosen[i]).reduce((cost, k) => cost + (group.has(k) ? 250 : 500), 0), 0)
  // Labels can still block each other. Then one takes another spot, and those in its way move on.
  labels.forEach(({ spots }, i) => {
    const blocking = inTheWay(i, chosen[i]).length
    if (!blocking) return
    const former = chosen, limit = scoreOf(i, chosen[i]) + 500 * blocking
    let best = former, most = 0
    for (const spot of spots) {
      if (spot.score >= limit) break
      const moved = new Set([i])
      chosen = [...former]
      chosen[i] = spot
      for (const k of moved) {
        if (k !== i) choose(k)
        for (const other of inTheWay(k, chosen[k])) moved.add(other)
      }
      const next = chosen, cost = costOf(moved)
      chosen = former
      const saved = costOf(moved) - cost
      if (saved > most) { best = next; most = saved }
    }
    chosen = best
  })
  return chosen
}

const xy = (p: Point) => `${p.x},${p.y}`

/** Allocate ports and route against current rectangles, including previously unrelated dragged obstacles. */
export function routeDiagramEdges(boxes: readonly LayoutBox[], edges: readonly LayoutEdge[], preferences: LayoutPreferences = {}): Record<string, RoutedEdge> {
  const byId = new Map(boxes.map((box, index) => [box.id, { box, index }]))
  const cards = boxes.map(box => outline(box, clearance))
  const ports = new Map<LayoutBox, Partial<Record<Side, Port[]>>>()
  // Lines in the order of their angle don't cross next to the card.
  function slope(box: LayoutBox, side: Side, other: LayoutBox) {
    const from = center(box), to = center(other)
    return side === 'east' || side === 'west' ? (to.y - from.y) / Math.max(1, Math.abs(to.x - from.x)) : (to.x - from.x) / Math.max(1, Math.abs(to.y - from.y))
  }
  function port(box: LayoutBox, side: Side, slope: number, order: number) {
    const result: Port = { box, side, slope, order: side === 'north' || side === 'east' ? order : -order, index: 0, count: 1 }
    const sides = ports.get(box) ?? {}
    ports.set(box, sides);
    (sides[side] ??= []).push(result)
    return result
  }
  const trunks = findTrunks(byId, edges), shared = new Map<string, Port>(), loops = new Map<LayoutBox, [Side, Side][]>()
  // Loops come last, as they go where there is space left.
  const ordered = [...edges].sort((a, b) => Number(a.source === a.target) - Number(b.source === b.target))
  const connections = ordered.flatMap((edge, i) => {
    const s = byId.get(edge.source), t = byId.get(edge.target)
    if (!s || !t) return []
    const a = s.box, b = t.box
    const trunk = trunks.get(edge.id)
    if (trunk) {
      const { hub, hubSide, leafSide } = trunk, key = `${hubSide} ${hub.id}`
      const hubPort = shared.get(key) ?? port(hub, hubSide, 0, 0)
      shared.set(key, hubPort)
      const leaf = hub === a ? b : a, leafPort = port(leaf, leafSide, slope(leaf, leafSide, hub), i)
      return [{ edge, source: hub === a ? hubPort : leafPort, target: hub === a ? leafPort : hubPort, trunk: true }]
    }
    const direction = relationshipDirection(edge, preferences)
    const inner = loops.get(a) ?? []
    const sides = a === b ? chooseCorner(a, inner, ports.get(a) ?? {}, cards) : chooseSides(a, b, direction === 'right' || direction === 'left', cards)
    if (a === b) loops.set(a, [...inner, sides])
    // Parallel links stay side by side when one end lists them clockwise and the other counterclockwise.
    const order = s.index <= t.index ? i + 1 : -i - 1
    // A loop starts and ends as close as possible to its corner.
    const source = port(a, sides[0], a !== b ? slope(a, sides[0], b) : sides[1] === 'north' ? -Infinity : Infinity, order)
    const target = port(b, sides[1], a !== b ? slope(b, sides[1], a) : sides[0] === 'east' ? Infinity : -Infinity, -order)
    return [{ edge, source, target, trunk: false }]
  })
  for (const sides of ports.values()) for (const list of Object.values(sides)) {
    list.sort((a, b) => a.slope - b.slope || a.order - b.order)
    list.forEach((port, i) => { port.index = i; port.count = list.length })
  }
  const lines = new Map<string, Line>()
  const routes = connections.map(({ edge, source, target, trunk }) => {
    const fromHub = trunk && source.side !== 'east' && source.side !== 'west'
    const branch = trunk ? fromHub ? trunkCurve(source, target, cards) : trunkCurve(target, source, cards)?.reverse() : undefined
    const curve = branch ?? curveBetween(source, target, cards)
    const line = trace(curve), length = lengthOf(line)
    lines.set(edge.id, { line, bounds: boundsOf(line) })
    const reversed = !!edge.inverse && readsBackwards(source, target)
    const text = (reversed ? edge.inverse!.label : edge.label) ?? ''
    // Next to a shared line, the label belongs on the last part, between the shared line and the subclass.
    const beside = branch && Math.abs(portPoint(source).x - portPoint(target).x) / 2 / length
    return { edge, curve, line, reversed, text, length, middle: beside && (fromHub ? 1 - beside : beside),
      crowded: source.count > 1 && target.count > 1,
      width: labelWidth(edge, text) }
  })
  // Reserve space for tall path descriptions first, then for labels with the least room to move.
  routes.sort((a, b) => (b.edge.labelLines?.length ?? 0) - (a.edge.labelLines?.length ?? 0) || (a.length - a.width) - (b.length - b.width))
  const surroundings = { cards: boxes.map(box => outline(box, 3)), lines }, labels = new Map<string, Label>()
  for (const { edge, line, middle, text, crowded, length, width } of routes) {
    // Near its own end, as it would count something else at the other one.
    const count = (end: string, text: string | undefined, at: number, half: [number, number]) => {
      if (text) labels.set(`${edge.id} ${end}`, findSpots(edge.id, line, text.length * 6 + 4, LABEL_LINE_HEIGHT - 1, at, surroundings, half))
    }
    const near = Math.min(0.5, 30 / Math.max(1, length))
    count('target', edge.cardinalityLabel, 1 - near, [0.5, 1])
    count('source', edge.sourceCardinalityLabel, near, [0, 0.5])
    // Low enough to fit between two multiplicities where a tall card is close to the next one.
    const height = (edge.labelLines?.length ?? 1) * LABEL_LINE_HEIGHT + 1
    // A tall description beside parallel links keeps the far end free for their labels.
    const preferred = middle ?? (edge.labelLines && crowded ? Math.min(0.5, (width / 2 + 12) / Math.max(1, length)) : 0.5)
    if (text) labels.set(edge.id, findSpots(edge.id, line, width, height, preferred, surroundings))
  }
  const chosen = placeLabels([...labels.values()]), spots = new Map([...labels.keys()].map((key, i) => [key, chosen[i]]))
  return Object.fromEntries(routes.map(({ edge, curve, line, reversed, text }) => {
    const [start, ...rest] = reversed ? [...curve].reverse() : curve
    const path = `M${xy(start)}` + rest.map((p, i) => `${i % 3 ? ' ' : ' C'}${xy(p)}`).join('')
    const [label, cardinality, sourceCardinality] = ['', ' target', ' source'].map(end => spots.get(edge.id + end))
    const corners = [label, cardinality, sourceCardinality].flatMap(spot => spot
      ? [{ x: spot.rect.left, y: spot.rect.top }, { x: spot.rect.right, y: spot.rect.bottom }] : [])
    const { left, right, top, bottom } = boundsOf([...line, ...corners])
    return [edge.id, { path, text, reversed, label: label?.point ?? line[Math.floor(line.length / 2)], cardinality: cardinality?.point,
      sourceCardinality: sourceCardinality?.point, area: { x: left, y: top, width: right - left, height: bottom - top } }]
  }))
}

/** People read left to right and top to bottom, in that order. */
function readsBackwards(source: Port, target: Port) {
  if (source.box === target.box) return false
  const a = center(source.box), b = center(target.box)
  const vertical = (side: Side) => side === 'north' || side === 'south'
  const upright = vertical(source.side) === vertical(target.side) ? vertical(source.side) : Math.abs(b.x - a.x) < Math.abs(b.y - a.y) / 2
  return upright ? b.y < a.y : b.x < a.x
}
