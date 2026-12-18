import { createArrangement, labelSpace, place, randomNumbers, refine, rework, separate, tips, totalPrice, type Arrangement, type Stack } from './diagram-arrangement'
import { relationshipDirection, type LayoutDirection, type LayoutPreferences } from './relationship-preferences'

export type { LayoutPreferences } from './relationship-preferences'
export { routeDiagramEdges } from './diagram-routing'

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export interface LayoutNode {
  id: string
  isCenter?: boolean
  width: number
  /** Enough for every connection to have its own place. */
  height: number
  /** Enough for the text. Positions refer to the text, so they don't depend on the number of connections. */
  contentHeight?: number
  shape?: 'rectangle' | 'ellipse'
}
export type LayoutBox = LayoutNode & Point
export type Positions = Record<string, Point>
export interface LayoutEdge {
  id: string
  source: string
  target: string
  property?: string
  kind?: string
  label?: string
  /** Names the link from its target to its source. */
  inverse?: { property: string; label: string }
  labelLines?: string[]
  /** How many targets a source has, and the other way around. Shown at the end of the line that it counts. */
  cardinalityLabel?: string
  sourceCardinalityLabel?: string
}

/** The least space between two cards: for a line to pass through, or for a connection with its label. */
const passage = 26, labelled = 50
const textHeight = (n: LayoutNode) => n.contentHeight ?? n.height
/** Space for connections above and below the text of a card. */
const margin = (n: LayoutNode) => (n.height - textHeight(n)) / 2
type Area = Point & Size
const areClose = (a: Area, b: Area, space: number) =>
  a.x < b.x + b.width + space && b.x < a.x + a.width + space && a.y < b.y + b.height + space && b.y < a.y + a.height + space

/** The outline of every card with a position. Cards extend evenly around their text, as far as others leave space. */
export function cardsAt<T extends LayoutNode>(nodes: readonly T[], edges: readonly LayoutEdge[], positions: Readonly<Positions>): (T & Point)[] {
  const placed = nodes.filter(n => positions[n.id])
  const linked = new Set(edges.flatMap(e => [`${e.source} ${e.target}`, `${e.target} ${e.source}`]))
  return placed.map(n => {
    const p = positions[n.id], wanted = margin(n), height = textHeight(n)
    let share = 1
    if (wanted) for (const o of placed) {
      const q = positions[o.id]
      if (o === n || p.x >= q.x + o.width || q.x >= p.x + n.width) continue
      const space = p.y < q.y ? q.y - p.y - height : p.y - q.y - textHeight(o)
      share = Math.min(share, Math.max(0, (space - (linked.has(`${n.id} ${o.id}`) ? labelled : passage)) / (wanted + margin(o))))
    }
    return { ...n, x: p.x, y: p.y - wanted * share, height: height + 2 * wanted * share }
  })
}

const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' } as const

/** Two columns beside an open corridor for a shared line, starting at a distance above or below the middle of a card. */
function columns(row: readonly LayoutNode[], side: 'up' | 'down', offset: number) {
  const result: Positions = {}
  let y = offset
  for (let i = 0; i < row.length; i += 2) {
    const pair = row.slice(i, i + 2)
    const height = Math.max(...pair.map(n => n.height))
    pair.forEach((n, index) => {
      result[n.id] = { x: index ? 100 : -100 - n.width, y: (side === 'up' ? -1 : 1) * (y + height / 2) - n.height / 2 }
    })
    y += height + 30
  }
  return result
}

// One-step views have a central class, its vertical hierarchy, and incoming
// and outgoing relations beside it. Placing the hierarchy as a single wide
// box pushes the side columns off-screen even when the corners are empty.
function focusLayout(focus: LayoutNode, nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], preferences: LayoutPreferences) {
  const sideOf = new Map<string, LayoutDirection>()
  const levels = new Map([[focus.id, 0]])
  const gap = { left: 90, right: 90, up: 72, down: 72 }
  const vertical = (side: LayoutDirection) => side === 'up' || side === 'down'
  for (const edge of edges) {
    if (edge.source === edge.target || edge.labelLines) return
    if (edge.source !== focus.id && edge.target !== focus.id) continue
    const direction = relationshipDirection(edge, preferences)
    const [id, side] = edge.source === focus.id ? [edge.target, direction] : [edge.source, opposite[direction]]
    if (!sideOf.has(id) || vertical(side) || (edge.property && preferences[edge.property] && !levels.has(id))) {
      sideOf.set(id, side)
    }
    if (vertical(side)) {
      levels.set(id, side === 'up' ? -1 : 1)
      gap[side] = Math.max(gap[side], tips + labelSpace(edge).height)
    }
  }

  // A promoted inherited declaration can attach to the visible parent.
  // Sort that parent's neighbors towards its end of the column.
  const order = new Map<string, number>()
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
    gap[side] = Math.max(gap[side], labelSpace(edge).width)
  }
  if (nodes.some(n => n !== focus && !sideOf.has(n.id))) return

  const result: Positions = { [focus.id]: { x: -focus.width / 2, y: -focus.height / 2 } }
  const members = (side: LayoutDirection) => nodes.filter(n => sideOf.get(n.id) === side)
  let extent = focus.height / 2
  for (const side of ['left', 'right'] as const) {
    const column = members(side).sort((a, b) => order.get(a.id)! - order.get(b.id)!)
    if (!column.length) continue
    const cardsHeight = column.reduce((sum, n) => sum + n.height, 0)
    const spacing = Math.max(passage, Math.min(64, (520 - cardsHeight) / Math.max(1, column.length - 1)))
    const height = cardsHeight + (column.length - 1) * spacing
    // A long column leaves the rest of the screen empty. Arrange many relations all around instead.
    if (height > 1000) return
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
    const near = focus.height / 2 + gap[side], offset = row.length === 1 ? near : Math.max(near + 10, extent + 32)
    // Wide sibling rows form two columns on the same side of the focus.
    if (width > 550 && row.length >= 4) {
      Object.assign(result, columns(row, side, offset))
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

/** Many subclasses without other relationships hang below their superclass on a shared line, and move along with it. */
function findStacks(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], preferences: LayoutPreferences) {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const touching = new Map<string, LayoutEdge[]>()
  for (const e of edges) for (const id of new Set([e.source, e.target])) touching.set(id, [...touching.get(id) ?? [], e])
  const rows = new Map<string, LayoutNode[]>()
  for (const [id, own] of touching) {
    const [edge] = own
    if (own.length > 1 || edge.source === edge.target || (edge.kind !== 'subClassOf' && edge.kind !== 'instanceOf')) continue
    const direction = relationshipDirection(edge, preferences), side = edge.source === id ? opposite[direction] : direction
    const key = `${side} ${edge.source === id ? edge.target : edge.source}`
    if (side === 'up' || side === 'down') rows.set(key, [...rows.get(key) ?? [], byId.get(id)!])
  }
  const members = new Map<string, Positions>(), stacks = new Map<string, Stack>()
  for (const [key, row] of rows) {
    const side = key.startsWith('up ') ? 'up' : 'down', id = key.slice(side.length + 1), host = byId.get(id)!
    if (row.length < 4 || stacks.has(id)) continue
    // Relative to the top left corner of the superclass.
    const positions = Object.fromEntries(Object.entries(columns(row, side, host.height / 2 + 40))
      .map(([member, p]) => [member, { x: p.x + host.width / 2, y: p.y + host.height / 2 }]))
    const boxes = row.map(n => ({ ...n, ...positions[n.id] }))
    const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
    members.set(id, positions)
    stacks.set(id, { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) - x, height: Math.max(...boxes.map(b => b.y + b.height)) - y })
  }
  return { members, stacks }
}

/**
 * A first arrangement: connected cards close to each other, others in proportion to their distance in the
 * diagram (stress minimization by gradient descent), with links pulled towards their preferred directions.
 * Every start leads to another one, always the same for the same diagram.
 */
function spread({ boxes, links, parts, placed }: Arrangement, start: number) {
  const count = parts.length, rounds = 60
  const random = randomNumbers(7 + start)
  // Begin with the cards on a spiral.
  const x: number[] = [], y: number[] = []
  parts.map((_, i) => ({ i, rank: start ? random() : i })).sort((a, b) => a.rank - b.rank).forEach(({ i }, at) => {
    x[i] = Math.cos(at * 2.4) * 70 * Math.sqrt(at + 1)
    y[i] = Math.sin(at * 2.4) * 50 * Math.sqrt(at + 1)
  })
  const reach = links.map(l => ({ x: (boxes[l.a].width + boxes[l.b].width) / 2 + l.room, y: (boxes[l.a].height + boxes[l.b].height) / 2 + l.rise + 12 }))
  const far = parts.map((_, i) => parts.map((_, k) => i === k ? 0 : Infinity))
  links.forEach((l, i) => {
    far[l.a][l.b] = far[l.b][l.a] = Math.min(l.up, l.down) < Math.min(l.left, l.right) ? reach[i].y * 1.1 : (reach[i].x + reach[i].y) / 2
  })
  for (let k = 0; k < count; k++) for (let i = 0; i < count; i++) for (let j = 0; j < count; j++) far[i][j] = Math.min(far[i][j], far[i][k] + far[k][j])
  const choice = links.map(random)
  const pairs = parts.flatMap((_, i) => parts.slice(0, i).map((_, k) => [i, k]))
  const distances = pairs.map(([i, k]) => far[i][k])
  const longest = Math.max(1, ...distances), shortest = Math.min(longest, ...distances)
  const decay = Math.log(longest ** 2 / (0.1 * shortest ** 2)) / (rounds - 1)
  for (let round = 0; round < rounds; round++) {
    const rate = longest ** 2 * Math.exp(-decay * round)
    for (let i = pairs.length - 1; i > 0; i--) {
      const k = Math.floor(random() * (i + 1));
      [pairs[i], pairs[k]] = [pairs[k], pairs[i]]
    }
    for (const [i, k] of pairs) {
      const dx = x[i] - x[k], dy = y[i] - y[k], length = Math.hypot(dx, dy) || 1
      const move = Math.min(1, rate / far[i][k] ** 2) * (length - far[i][k]) / 2 / length
      x[i] -= dx * move; y[i] -= dy * move; x[k] += dx * move; y[k] += dy * move
    }
    links.forEach((l, i) => {
      const dx = x[l.b] - x[l.a], dy = y[l.b] - y[l.a], worst = Math.max(l.up, l.down, l.left, l.right)
      const aside = (v: number) => Math.max(-40, Math.min(40, v * 0.6))
      const goals = [{ cost: l.up, x: aside(dx), y: -reach[i].y }, { cost: l.down, x: aside(dx), y: reach[i].y },
        { cost: l.left, x: -reach[i].x, y: aside(dy) }, { cost: l.right, x: reach[i].x, y: aside(dy) }].filter(g => g.cost < worst)
      if (!goals.length) return
      // The nearest of the preferred directions, or in every other start any of the best.
      const least = Math.min(...goals.map(g => g.cost)), equal = goals.filter(g => g.cost === least)
      const distance = (g: Point) => Math.hypot(g.x - dx, g.y - dy)
      const goal = start % 2 ? equal[Math.floor(choice[i] * equal.length)] : goals.reduce((p, q) => distance(q) < distance(p) ? q : p)
      const move = 0.35 * Math.min(1.4, worst)
      x[l.a] -= (goal.x - dx) * move; y[l.a] -= (goal.y - dy) * move; x[l.b] += (goal.x - dx) * move; y[l.b] += (goal.y - dy) * move
    })
  }
  parts.forEach((own, i) => {
    const move = { x: x[i] - boxes[i].width / 2 - boxes[i].x, y: y[i] - boxes[i].height / 2 - boxes[i].y }
    for (const k of own) { boxes[k].x += move.x; boxes[k].y += move.y; placed[k] = true }
  })
}

/** Cards that are connected to each other, directly or through others. */
function connectedGroups(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[]) {
  const group = new Map(nodes.map(n => [n.id, [n]]))
  for (const e of edges) {
    const a = group.get(e.source), b = group.get(e.target)
    if (!a || !b || a === b) continue
    for (const n of b) { a.push(n); group.set(n.id, a) }
  }
  return [...new Set(group.values())]
}

/** Arrange connected cards, starting in several ways. Large diagrams take longer, so they get fewer attempts. */
async function arrangeGroup(group: readonly LayoutNode[], links: readonly LayoutEdge[], preferences: LayoutPreferences, canvas: Size,
  stacks: ReadonlyMap<string, Stack>) {
  const all = group.map((_, i) => i), rounds = Math.max(2, Math.min(5, Math.round(400 / group.length)))
  const starts = Math.max(1, Math.min(12, Math.floor(144 / group.length)))
  let best: Arrangement | undefined, lowest = Infinity
  for (let start = 0; start < starts; start++) {
    const arrangement = createArrangement(group, links, preferences, canvas, {}, stacks)
    if (group.length === 1) return arrangement
    spread(arrangement, start)
    separate(arrangement, 15)
    await refine(arrangement, all, 2)
    const total = totalPrice(arrangement)
    if (total < lowest) { lowest = total; best = arrangement }
  }
  await refine(best!, all, rounds - 2)
  await rework(best!, Math.min(80, Math.round(2400 / group.length)))
  await refine(best!, all, 1)
  return best!
}

const defaultCanvas = { width: 1150, height: 800 }
/** A narrow canvas should not squeeze a diagram at the cost of everything else. */
const usable = ({ width, height }: Size) => ({ width: Math.max(700, width), height: Math.max(500, height) })

/** Arrange a diagram from scratch, in the shape of the canvas. */
export async function layoutDiagram(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], preferences: LayoutPreferences = {},
  canvas: Size = defaultCanvas): Promise<Positions> {
  const corners = await arrange(nodes, edges, preferences, usable(canvas))
  return Object.fromEntries(nodes.map(n => [n.id, { x: corners[n.id].x, y: corners[n.id].y + margin(n) }]))
}

async function arrange(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], preferences: LayoutPreferences, canvas: Size): Promise<Positions> {
  const focus = nodes.find(node => node.isCenter)
  const positions = focus && focusLayout(focus, nodes, edges, preferences)
  if (positions) return positions
  const known = new Set(nodes.map(n => n.id))
  const links = edges.filter(e => known.has(e.source) && known.has(e.target))
  const { members, stacks } = findStacks(nodes, links, preferences)
  const stacked = new Set([...members.values()].flatMap(m => Object.keys(m)))
  const hosts = nodes.filter(n => !stacked.has(n.id))
  const linked = new Set(links.flatMap(e => [e.source, e.target]))
  const groups: (Area & { boxes: LayoutBox[]; gap: number })[] = []
  for (const group of connectedGroups(hosts, links)) {
    const { boxes } = await arrangeGroup(group, links, preferences, canvas, stacks)
    const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
    groups.push({ boxes, x, y, width: Math.max(...boxes.map(b => b.x + b.width)) - x, height: Math.max(...boxes.map(b => b.y + b.height)) - y,
      gap: linked.has(group[0].id) ? 60 : 28 })
  }
  // Fill rows with the separate groups, and then with cards without any links.
  groups.sort((a, b) => b.gap - a.gap || b.height - a.height)
  const area = groups.reduce((sum, g) => sum + (g.width + g.gap) * (g.height + g.gap), 0)
  const limit = Math.max(...groups.map(g => g.width), Math.sqrt(area * canvas.width / canvas.height))
  const result: Positions = {}
  let x = 0, y = 0, next = 0
  for (const g of groups) {
    if (x && x + g.width > limit) { x = 0; y = next }
    for (const b of g.boxes) if (known.has(b.id)) {
      result[b.id] = { x: Math.round(b.x - g.x + x), y: Math.round(b.y - g.y + y) }
      for (const [id, p] of Object.entries(members.get(b.id) ?? {})) result[id] = { x: result[b.id].x + p.x, y: result[b.id].y + p.y }
    }
    x += g.width + g.gap
    next = Math.max(next, y + g.height + g.gap)
  }
  return result
}

/**
 * Fit new and changed cards into an arrangement that may have been made by hand. All others stay where they are,
 * unless a card that has grown would cover them or a label beside it. Returns the positions to add or change.
 */
export async function extendLayout(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], preferences: LayoutPreferences,
  positions: Readonly<Positions>, previous: readonly LayoutNode[] = [], canvas: Size = defaultCanvas): Promise<Positions> {
  const before = new Map(previous.map(n => [n.id, n]))
  const kept: Positions = {}, grown = new Set<string>()
  for (const n of nodes) {
    const p = positions[n.id], old = before.get(n.id)
    if (!p) continue
    const changed = old && (old.width !== n.width || textHeight(old) !== textHeight(n))
    // The title stays in place.
    kept[n.id] = changed ? { x: p.x + (old.width - n.width) / 2, y: p.y } : p
    if (changed) grown.add(n.id)
  }
  // A card that is shown again returns to its old place, unless that has been taken.
  const area = (n: LayoutNode) => ({ ...kept[n.id], width: n.width, height: textHeight(n) })
  for (const n of nodes) {
    if (!previous.length || before.has(n.id) || !kept[n.id]) continue
    if (nodes.some(o => o !== n && kept[o.id] && areClose(area(n), area(o), 0))) delete kept[n.id]
  }

  const present = new Map(cardsAt(nodes, edges, kept).map(b => [b.id, b]))
  const cards = nodes.map(n => present.get(n.id) ?? n), byId = new Map(nodes.map(n => [n.id, n]))
  const links = edges.filter(e => byId.has(e.source) && byId.has(e.target))
  const { members, stacks } = findStacks(cards, links, preferences)
  for (const [id, stack] of stacks) {
    // Only new subclasses form a stack, and below an existing superclass only if there is space.
    const host = present.get(id), space = host && { ...stack, x: host.x + stack.x, y: host.y + stack.y }
    if (Object.keys(members.get(id)!).some(m => present.has(m)) || (space && [...present.values()].some(b => b !== host && areClose(space, b, 24)))) {
      stacks.delete(id)
      members.delete(id)
    }
  }
  const stacked = new Set([...members.values()].flatMap(m => Object.keys(m)))
  const group = cards.filter(n => !stacked.has(n.id))
  const arrangement = createArrangement(group, links, preferences, usable(canvas), Object.fromEntries(present), stacks)
  const indexes = (accept: (id: string) => boolean) => group.flatMap((n, i) => accept(n.id) ? [i] : [])
  if (grown.size) {
    const former = new Map(cardsAt(previous, edges, positions).map(b => [b.id, b]))
    separate(arrangement, 12, new Set(indexes(id => grown.has(id))), former)
  }
  const waiting = indexes(id => !present.has(id))
  place(arrangement, waiting)
  await refine(arrangement, waiting, 2)

  const result: Positions = {}
  group.forEach((n, i) => {
    const box = arrangement.boxes[i], old = present.get(n.id), p = kept[n.id]
    if (!old) result[n.id] = { x: box.x, y: box.y + margin(n) }
    else if (p !== positions[n.id] || box.x !== old.x || box.y !== old.y) result[n.id] = { x: p.x + box.x - old.x, y: p.y + box.y - old.y }
    for (const [id, offset] of Object.entries(members.get(n.id) ?? {})) result[id] = { x: box.x + offset.x, y: box.y + offset.y + margin(byId.get(id)!) }
  })
  return result
}
