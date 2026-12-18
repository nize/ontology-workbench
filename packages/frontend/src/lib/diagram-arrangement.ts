import type { LayoutBox, LayoutEdge, LayoutNode, Point, Size } from './diagram-layout'
import { labelWidth } from './diagram-routing'
import { directionBonus, type LayoutPreferences } from './relationship-preferences'

/**
 * What every flaw in an arrangement costs. Readability comes first: ignoring a preferred direction always costs
 * less than a crossing. Lines bend around cards later, so straight lines between centers suffice here.
 */
const price = { overlap: 40, behind: 7, crossing: 3, length: 1 / 110, cramped: 1 / 10, footprint: 20, direction: 2.8 }
const gapX = 30, gapY = 26
/** Distance at which a line is still behind a card. */
const margin = 12
/** Space between two cards above each other: an arrow tip on either side, and a row for every label line. */
export const tips = 32
const row = 18
/** Additional space for every multiplicity, with cards beside or above each other. */
const count = { width: 36, height: 24 }
/** How much of its space a label can do without. */
const slack = 18

/** The space for the texts on a link, between two cards beside or above each other. */
export function labelSpace(edge: LayoutEdge): Size {
  const width = Math.max(labelWidth(edge, edge.label), labelWidth(edge, edge.inverse?.label)), height = (edge.labelLines?.length ?? 1) * row
  const counts = Number(!!edge.cardinalityLabel) + Number(!!edge.sourceCardinalityLabel)
  return { width: Math.min(260, width + 32) + counts * count.width, height: height + counts * count.height }
}

interface Link {
  a: number
  b: number
  /** Parallel links count for less than separate ones. */
  weight: number
  room: number
  rise: number
  /** Price for finding b above, below, left or right of a. */
  up: number; down: number; left: number; right: number
}

/** Space beside a card that moves along with it, relative to the card. */
export type Stack = Point & Size
/** The space for loops is soft: they can run around another corner instead. */
type Box = LayoutBox & { soft?: boolean }

export interface Arrangement {
  /** All cards, followed by the stacks and loops attached to them. */
  boxes: Box[]
  links: Link[]
  /** The links of every box. */
  own: Link[][]
  /** Boxes without a position are left out until they are placed. */
  placed: boolean[]
  /** A card and everything attached to it, as indexes into boxes. */
  parts: number[][]
  canvas: Size
}

export function createArrangement(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], preferences: LayoutPreferences,
  canvas: Size, positions: Readonly<Record<string, Point>> = {}, stacks: ReadonlyMap<string, Stack> = new Map()): Arrangement {
  const index = new Map(nodes.map((n, i) => [n.id, i]))
  const links = new Map<string, Link>(), loops = new Map<number, number>()
  for (const edge of edges) {
    const source = index.get(edge.source), target = index.get(edge.target)
    if (source === undefined || target === undefined) continue
    if (source === target) { loops.set(source, (loops.get(source) ?? 0) + 1); continue }
    const a = Math.min(source, target), b = Math.max(source, target), key = `${a}/${b}`
    const link: Link = links.get(key) ?? { a, b, weight: 0.65, room: 0, rise: tips, up: 0, down: 0, left: 0, right: 0 }
    const { width, height } = labelSpace(edge)
    link.weight += 0.35
    link.room = Math.max(link.room, width)
    link.rise += height
    const bonus = directionBonus(edge, preferences)
    for (const d of ['up', 'down', 'left', 'right'] as const) {
      const seen = source === a ? d : ({ up: 'down', down: 'up', left: 'right', right: 'left' } as const)[d]
      if (!bonus.directions.includes(d)) link[seen] = Math.min(price.direction, link[seen] + bonus.value)
    }
    links.set(key, link)
  }
  const all = [...links.values()]
  const boxes: Box[] = nodes.map(n => ({ ...n, ...(positions[n.id] ?? { x: 0, y: 0 }) }))
  const placed = nodes.map(n => !!positions[n.id]), parts = nodes.map((_, i) => [i])
  const attach = (i: number, area: Stack, soft: boolean) => {
    parts[i].push(boxes.length)
    placed.push(placed[i])
    boxes.push({ ...area, id: `${nodes[i].id} ${boxes.length}`, soft, x: boxes[i].x + area.x, y: boxes[i].y + area.y })
  }
  nodes.forEach((n, i) => {
    const stack = stacks.get(n.id), reach = 12 + 16 * (loops.get(i) ?? 0), x = n.width / 2 + 14, y = n.height / 2 - 14
    if (stack) attach(i, stack, false)
    // Loops run around the top right corner, beside links that go straight up or to the right.
    if (loops.has(i)) attach(i, { x, y: -reach, width: n.width - x + reach, height: y + reach }, true)
  })
  return { boxes, links: all, own: boxes.map((_, i) => all.filter(l => l.a === i || l.b === i)), placed, parts, canvas }
}

const centerX = (b: LayoutBox) => b.x + b.width / 2
const centerY = (b: LayoutBox) => b.y + b.height / 2

function linkPrice(a: LayoutBox, b: LayoutBox, link: Link) {
  const dx = centerX(b) - centerX(a), dy = centerY(b) - centerY(a)
  const x = Math.abs(dx) - (a.width + b.width) / 2, y = Math.abs(dy) - (a.height + b.height) / 2
  const apart = Math.max(x, y, 0)
  // How far the cards are from leaving room for the label, in the direction that needs the least.
  const missing = Math.max(0, Math.min(link.room - Math.max(0, x), y > 0 ? link.rise - y : Infinity))
  // A diagonal neighbor lies in both directions. The more it leans one way, the less it counts as the other.
  const lean = (clear: number, other: number) => clear < 16 ? Infinity : 0.4 * Math.min(1, Math.max(0, other - clear) / 250)
  const sideways = (dx > 0 ? link.right : link.left) + lean(x, y)
  const upright = (dy > 0 ? link.down : link.up) + lean(y, x)
  const toward = Math.min(sideways, upright)
  // The space that the label needs is free. Otherwise cards would rather be above each other than read well.
  const wide = Math.max(0, x), high = Math.max(0, y), free = wide + high && (wide * link.room + high * link.rise) / (wide + high)
  return link.weight * Math.max(0, Math.hypot(wide, high) * 0.7 + apart * 0.3 - free) * price.length
    + missing * price.cramped
    + (toward === Infinity ? 3 : toward)
}

function overlapPrice(a: LayoutBox, b: LayoutBox) {
  const x = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + gapX
  const y = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + gapY
  return x > 0.01 && y > 0.01 ? price.overlap * (0.3 + Math.min(x, y) / 40) : 0
}

/** Whether the line between two centers runs behind a card. */
function isBehind(a: LayoutBox, b: LayoutBox, card: LayoutBox) {
  const x = centerX(a), y = centerY(a), dx = centerX(b) - x, dy = centerY(b) - y
  const left = card.x - margin - x, right = card.x + card.width + margin - x, top = card.y - margin - y, bottom = card.y + card.height + margin - y
  if (Math.max(0, dx) < left || Math.min(0, dx) > right || Math.max(0, dy) < top || Math.min(0, dy) > bottom) return false
  // The card's corners lie on both sides of the line.
  const p = dx * top - dy * left, q = dx * top - dy * right, r = dx * bottom - dy * left, s = dx * bottom - dy * right
  return Math.min(p, q, r, s) < 0 && Math.max(p, q, r, s) > 0
}

function doCross(a: LayoutBox, b: LayoutBox, c: LayoutBox, d: LayoutBox) {
  const ax = centerX(a), ay = centerY(a), bx = centerX(b), by = centerY(b)
  const cx = centerX(c), cy = centerY(c), dx = centerX(d), dy = centerY(d)
  if (Math.max(ax, bx) < Math.min(cx, dx) || Math.max(cx, dx) < Math.min(ax, bx)
    || Math.max(ay, by) < Math.min(cy, dy) || Math.max(cy, dy) < Math.min(ay, by)) return false
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px)
  return side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0
}
const crossingPrice = (l: Link, m: Link) => price.crossing * Math.sqrt(l.weight * m.weight)
const isSeparate = (l: Link, m: Link) => l.a !== m.a && l.a !== m.b && l.b !== m.a && l.b !== m.b

/** What lines cost because of box i: its own lines crossing others or running behind cards, and lines behind it. */
function linePrice({ boxes, links, own, placed, parts }: Arrangement, i: number, limit: number) {
  let sum = 0
  for (const l of own[i]) {
    if (!placed[l.a] || !placed[l.b]) continue
    const a = boxes[l.a], b = boxes[l.b]
    for (let k = 0; k < boxes.length; k++) if (k !== l.a && k !== l.b && placed[k] && isBehind(a, b, boxes[k])) sum += price.behind
    if (sum >= limit) return sum
    for (const m of links) {
      if (placed[m.a] && placed[m.b] && isSeparate(l, m) && doCross(a, b, boxes[m.a], boxes[m.b])) sum += crossingPrice(l, m)
    }
    if (sum >= limit) return sum
  }
  for (const m of links) if (m.a !== i && m.b !== i && placed[m.a] && placed[m.b]) {
    for (const part of parts[i]) if (isBehind(boxes[m.a], boxes[m.b], boxes[part])) sum += price.behind
  }
  return sum
}

type Rect = { left: number; right: number; top: number; bottom: number }
function bounds(boxes: readonly LayoutBox[]): Rect {
  const r = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
  for (const b of boxes) {
    r.left = Math.min(r.left, b.x); r.right = Math.max(r.right, b.x + b.width)
    r.top = Math.min(r.top, b.y); r.bottom = Math.max(r.bottom, b.y + b.height)
  }
  return r
}

/** Size counts once a diagram no longer fits the canvas, as it then has to be drawn smaller. */
const footprint = ({ left, right, top, bottom }: Rect, canvas: Size) =>
  price.footprint * Math.max(0, (right - left) / canvas.width - 0.9, (bottom - top) / canvas.height - 0.9)

/** What an entire arrangement costs, to compare it with others. */
export function totalPrice({ boxes, links, canvas }: Arrangement) {
  let sum = footprint(bounds(boxes), canvas)
  boxes.forEach((a, i) => { for (let k = 0; k < i; k++) sum += overlapPrice(a, boxes[k]) })
  links.forEach((l, i) => {
    const a = boxes[l.a], b = boxes[l.b]
    sum += linkPrice(a, b, l)
    boxes.forEach((card, k) => { if (k !== l.a && k !== l.b && isBehind(a, b, card)) sum += price.behind })
    for (let k = 0; k < i; k++) if (isSeparate(l, links[k]) && doCross(a, b, boxes[links[k].a], boxes[links[k].b])) sum += crossingPrice(l, links[k])
  })
  return sum
}

/** Positions worth trying for a card: beside, above and below (some of) its neighbors, in line with other cards nearby. */
function spots({ boxes, own, placed, parts }: Arrangement, i: number, outer: Rect) {
  const { x: homeX, y: homeY, width, height } = boxes[i]
  // Values close to each other are one spot. The reward is for lining up with other cards.
  const xs = new Map<number, { at: number; reward: number }>(), ys: typeof xs = new Map()
  const offer = (values: typeof xs, at: number, reward = 0) => {
    const key = Math.round(at / 6)
    if ((values.get(key)?.reward ?? -1) < reward) values.set(key, { at: Math.round(at), reward })
  }
  let x = 0, y = 0, count = 0
  for (const link of own[i]) {
    const k = link.a === i ? link.b : link.a, o = boxes[k]
    if (!placed[k]) continue
    count++
    x += centerX(o)
    y += centerY(o)
    if (count > 8) continue
    offer(xs, o.x + o.width + link.room)
    offer(xs, o.x - link.room - width)
    offer(xs, centerX(o) - width / 2, 0.3)
    offer(ys, centerY(o) - height / 2, 0.3)
    offer(ys, o.y + o.height + link.rise + 4)
    offer(ys, o.y - link.rise - 4 - height)
  }
  const around = boxes.filter((_, k) => placed[k] && !parts[i].includes(k))
  if (!count) for (const o of around) { x += centerX(o); y += centerY(o); count++ }
  x /= count || 1
  y /= count || 1
  offer(xs, x - width / 2)
  offer(ys, y - height / 2)
  around.sort((a, b) => Math.hypot(centerX(a) - x, centerY(a) - y) - Math.hypot(centerX(b) - x, centerY(b) - y))
  for (const o of around.slice(0, 10)) {
    offer(xs, centerX(o) - width / 2, 0.2)
    offer(xs, o.x, 0.2)
    offer(xs, o.x + o.width - width, 0.2)
    offer(ys, centerY(o) - height / 2, 0.2)
  }
  // Next to other cards, or outside the diagram, where there is always space.
  for (const part of parts[i]) {
    const p = boxes[part], dx = p.x - homeX, dy = p.y - homeY
    for (const o of around.length ? [...around.slice(0, 10), { x: outer.left, y: outer.top, width: outer.right - outer.left, height: outer.bottom - outer.top }] : []) {
      offer(xs, o.x + o.width + gapX - dx)
      offer(xs, o.x - gapX - p.width - dx)
      offer(ys, o.y + o.height + gapY - dy)
      offer(ys, o.y - gapY - p.height - dy)
    }
  }
  return { xs: [...xs.values()], ys: [...ys.values()] }
}

/** Move one card to the best spot, given all others. Returns whether that improved the arrangement. */
function settle(arrangement: Arrangement, i: number): boolean {
  const { boxes, own, placed } = arrangement
  const box = boxes[i], home = { x: box.x, y: box.y }
  const parts = arrangement.parts[i].map(k => ({ box: boxes[k], dx: boxes[k].x - box.x, dy: boxes[k].y - box.y }))
  const moveTo = (x: number, y: number) => { for (const p of parts) { p.box.x = x + p.dx; p.box.y = y + p.dy } }
  const others = boxes.filter((_, k) => placed[k] && !arrangement.parts[i].includes(k))
  const links = own[i].filter(l => placed[l.a === i ? l.b : l.a])
  const outer = bounds(others)
  // Everything but the lines, which are expensive to check. Stops early once a spot can no longer win.
  const basePrice = (near: readonly (readonly LayoutBox[])[], limit: number) => {
    const all = { ...outer }
    for (const { box: b } of parts) {
      all.left = Math.min(all.left, b.x); all.right = Math.max(all.right, b.x + b.width)
      all.top = Math.min(all.top, b.y); all.bottom = Math.max(all.bottom, b.y + b.height)
    }
    let sum = footprint(all, arrangement.canvas)
    for (let p = 0; p < parts.length; p++) for (let k = 0; k < near[p].length && sum < limit; k++) sum += overlapPrice(parts[p].box, near[p][k])
    for (let k = 0; k < links.length && sum < limit; k++) sum += linkPrice(boxes[links[k].a], boxes[links[k].b], links[k])
    return sum
  }
  const { xs, ys } = spots(arrangement, i, outer)
  const rewardAt = (values: typeof xs, at: number) => values.find(v => Math.abs(v.at - at) < 1)?.reward ?? 0
  // A card stays in place unless another spot is better.
  let best = placed[i] ? basePrice(parts.map(() => others), Infinity) + linePrice(arrangement, i, Infinity)
    - rewardAt(xs, home.x) - rewardAt(ys, home.y) - 0.03 : Infinity
  for (const k of arrangement.parts[i]) placed[k] = true
  let chosen: Point | undefined, lowest = Infinity
  const consider = ({ x, y, base }: Point & { base: number }) => {
    moveTo(x, y)
    const sum = base + linePrice(arrangement, i, best - base)
    if (sum < best) { best = sum; chosen = { x, y } }
  }
  const candidates: (Point & { base: number })[] = []
  for (const x of xs) {
    const near = parts.map(p => others.filter(o => o.x < x.at + p.dx + p.box.width + gapX && o.x + o.width > x.at + p.dx - gapX))
    for (const y of ys) {
      moveTo(x.at, y.at)
      const reward = x.reward + y.reward, base = basePrice(near, best + reward) - reward
      if (base >= best) continue
      const spot = { x: x.at, y: y.at, base }
      // A good spot early on rules out many others.
      if (base < lowest) { lowest = base; consider(spot) } else candidates.push(spot)
    }
  }
  candidates.sort((a, b) => a.base - b.base)
  for (const spot of candidates.slice(0, 60)) {
    if (spot.base >= best) break
    consider(spot)
  }
  const { x, y } = chosen ?? home
  moveTo(x, y)
  return !!chosen
}

/** Place cards one by one, best connected first, each at the best spot given those already there. */
export function place(arrangement: Arrangement, waiting: readonly number[]) {
  const { own, placed } = arrangement
  const left = new Set(waiting)
  while (left.size) {
    let next = -1, most = -1
    for (const i of left) {
      let score = own[i].length / 1000
      for (const l of own[i]) if (placed[l.a === i ? l.b : l.a]) score++
      if (score > most) { most = score; next = i }
    }
    left.delete(next)
    settle(arrangement, next)
  }
}

/**
 * Take out a few neighboring cards and place them again, and keep that if the whole diagram gets better. This can
 * fold a long branch, which is impossible one card at a time.
 */
export async function rework(arrangement: Arrangement, rounds: number) {
  const { boxes, own, parts, placed } = arrangement, pause = pauses(), random = randomNumbers(11)
  let lowest = totalPrice(arrangement)
  for (let round = 0; round < rounds; round++) {
    // Follow links at random. Hubs stay where they are, as everything else depends on them.
    const taken = new Set<number>(), size = Math.min(parts.length - 1, 3 + Math.floor(random() * 6))
    for (let i = Math.floor(random() * parts.length), steps = 0; taken.size < size && steps < 40; steps++) {
      if (own[i].length <= 8) taken.add(i)
      const link = own[i][Math.floor(random() * own[i].length)]
      i = link.a === i ? link.b : link.a
    }
    const before = boxes.map(b => ({ x: b.x, y: b.y }))
    for (const i of taken) for (const k of parts[i]) placed[k] = false
    place(arrangement, [...taken])
    const total = totalPrice(arrangement)
    if (total < lowest) lowest = total
    else boxes.forEach((b, k) => Object.assign(b, before[k]))
    await pause()
  }
}

/** Try every card in turn, outer cards first, until nothing improves. */
export async function refine(arrangement: Arrangement, movable: readonly number[], rounds: number) {
  const { own } = arrangement, pause = pauses()
  const order = [...movable].sort((a, b) => own[a].length - own[b].length || a - b)
  for (let round = 0; round < rounds; round++) {
    let improved = false
    for (const i of order) {
      if (own[i].length && settle(arrangement, i)) improved = true
      await pause()
    }
    if (!improved) break
  }
}

/** Repeatable random numbers between 0 and 1. */
export function randomNumbers(seed: number) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647
}

/** Lets a visible page respond every now and then during a long calculation. */
function pauses() {
  let since = performance.now()
  return async () => {
    if (globalThis.document?.hidden || performance.now() - since < 25) return
    await new Promise(resolve => setTimeout(resolve))
    since = performance.now()
  }
}

/** The space between two cards beside and above each other, negative where they overlap. */
const between = (a: LayoutBox, b: LayoutBox) =>
  ({ x: Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width), y: Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height) })

/**
 * Push cards apart along the shorter way until there is some space between them. Given grown cards and all former
 * outlines, only cards in the way move. Linked cards then also keep the space that their label had between them.
 */
export function separate({ boxes, parts, placed, own }: Arrangement, space: number, grown?: ReadonlySet<number>, former?: ReadonlyMap<string, LayoutBox>) {
  const affected = new Set(grown), before = boxes.map(b => former?.get(b.id) ?? { ...b })
  // A single grown card stays in place. Several give way as well, or others could be stuck between them.
  const still = grown?.size === 1 ? [...grown][0] : undefined
  const needed = (p: number, q: number): Point => {
    const link = grown && own[p].find(l => l.a === q || l.b === q)
    if (!link) return { x: space, y: space }
    // Beside or above each other, wherever the label used to fit. If it never did, where less was missing.
    const had = between(before[p], before[q]), x = had.x > 0 ? link.room - had.x : Infinity, y = had.y > 0 ? link.rise - had.y : Infinity
    return { x: x <= Math.max(slack, y) ? Math.max(space, Math.min(link.room, had.x)) : Infinity,
      y: y <= Math.max(slack, x) ? Math.max(space, Math.min(link.rise, had.y)) : Infinity }
  }
  const fits = (missing: number, need: number) => missing <= Math.min(slack, need - space) + 0.5
  for (let round = 0; round < 120; round++) {
    let moved = false
    for (let i = 0; i < parts.length; i++) for (let k = 0; k < i; k++) {
      if (!placed[i] || !placed[k] || (grown && !affected.has(i) && !affected.has(k))) continue
      for (const p of parts[i]) for (const q of parts[k]) {
        const a = boxes[p], b = boxes[q]
        if (grown && (a.soft || b.soft)) continue
        const gap = between(a, b), need = needed(p, q), x = need.x - gap.x, y = need.y - gap.y
        if (fits(x, need.x) || fits(y, need.y)) continue
        moved = true
        affected.add(i).add(k)
        const dx = x < y ? centerX(a) >= centerX(b) ? x : -x : 0, dy = x < y ? 0 : centerY(a) >= centerY(b) ? y : -y
        const share = i === still ? 0 : k === still ? 1 : 0.5
        for (const o of parts[i]) { boxes[o].x += dx * share; boxes[o].y += dy * share }
        for (const o of parts[k]) { boxes[o].x -= dx * (1 - share); boxes[o].y -= dy * (1 - share) }
      }
    }
    if (!moved) break
  }
}
