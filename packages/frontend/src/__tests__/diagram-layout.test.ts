import { describe, expect, it } from 'vitest'
import { cardsAt, extendLayout, layoutDiagram, routeDiagramEdges, type LayoutBox, type LayoutEdge, type LayoutNode, type Point, type Positions } from '../lib/diagram-layout'
import type { RoutedEdge } from '../lib/diagram-routing'
import { directionBonus, parsePreferences, partDirection, relationshipDirection } from '../lib/relationship-preferences'

const node = (id: string): LayoutNode => ({ id, width: 120, height: 56 })
const edge = (source: string, target: string, property: string): LayoutEdge => ({ id: `${source}/${property}/${target}`, source, target, property })
const subclass = 'http://www.w3.org/2000/01/rdf-schema#subClassOf'
const isA = (child: string, parent: string): LayoutEdge => ({ ...edge(child, parent, subclass), kind: 'subClassOf', label: 'subclass of' })
const named = (source: string, target: string, label: string): LayoutEdge => ({ ...edge(source, target, `urn:${label}`), label })
const center = (b: LayoutBox) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
const overlap = (boxes: LayoutBox[]) => boxes.some((a, i) => boxes.some((b, k) => k < i &&
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height))

/** Points along a path, which consists of a start and Bézier curves. */
function trace(path: string) {
  const [start, ...rest] = path.match(/[^\sMC]+/g)!.map(p => p.split(',').map(Number)).map(([x, y]) => ({ x, y }))
  const line = [start]
  for (let i = 0, a = start; i < rest.length; a = rest[i + 2], i += 3) for (let n = 1; n <= 20; n++) {
    const t = n / 20, at = (k: 'x' | 'y') => (1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * rest[i][k] + 3 * (1 - t) * t ** 2 * rest[i + 1][k] + t ** 3 * rest[i + 2][k]
    line.push({ x: at('x'), y: at('y') })
  }
  return line
}
const crosses = (path: string, box: LayoutBox) =>
  trace(path).some(p => p.x > box.x + 1 && p.x < box.x + box.width - 1 && p.y > box.y + 1 && p.y < box.y + box.height - 1)
/** Everything written on a link, as large as it is drawn. */
const texts = (e: LayoutEdge, { text, label, cardinality, sourceCardinality }: RoutedEdge): LayoutBox[] =>
  ([[label, text], [cardinality, e.cardinalityLabel], [sourceCardinality, e.sourceCardinalityLabel]] as const).flatMap(([at, written], i) =>
    at && written ? [{ id: `${e.id} ${i}`, x: at.x - written.length * 2.5, y: at.y - 6, width: written.length * 5, height: 12 }] : [])
const isOnLine = (path: string, text: LayoutBox) => trace(path).some(p => Math.hypot(p.x - center(text).x, p.y - center(text).y) < 8)
/** Whether two paths cross each other. */
function meet(first: string, second: string) {
  const a = trace(first), b = trace(second)
  const side = (o: Point, p: Point, q: Point) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
  return a.slice(1).some((p, i) => b.slice(1).some((q, k) => side(a[i], p, b[k]) * side(a[i], p, q) < 0 && side(b[k], q, a[i]) * side(b[k], q, p) < 0))
}
/** The sharpest turn between two pieces of a line, in degrees. */
function sharpestTurn(path: string) {
  const line = trace(path).filter((p, i, all) => !i || Math.hypot(p.x - all[i - 1].x, p.y - all[i - 1].y) > 0.5)
  const angles = line.slice(1).map((p, i) => Math.atan2(p.y - line[i].y, p.x - line[i].x) * 180 / Math.PI)
  return Math.max(...angles.slice(1).map((a, i) => Math.abs((a - angles[i] + 540) % 360 - 180)))
}

describe('placement', () => {
  it('uses the space below the side columns for a wide one-step hierarchy with a shared line', async () => {
    const focus = { ...node('focus'), isCenter: true }
    const siblings = Array.from({ length: 8 }, (_, i) => node('child' + i))
    const nodes = [focus, node('parent'), node('left'), node('right'), ...siblings]
    const edges = [...siblings.map(n => isA(n.id, 'focus')), edge('focus', 'parent', subclass), edge('left', 'focus', 'urn:uses'), edge('focus', 'right', 'urn:uses')]
    const positions = await layoutDiagram(nodes, edges)
    const boxes = cardsAt(nodes, edges, positions)
    expect(Math.max(...boxes.map(b => b.x + b.width)) - Math.min(...boxes.map(b => b.x))).toBeLessThan(600)
    expect(positions.parent.y).toBeLessThan(positions.focus.y)
    expect(positions.left.x).toBeLessThan(positions.focus.x)
    expect(positions.right.x).toBeGreaterThan(positions.focus.x)
    const routes = routeDiagramEdges(boxes, edges)
    const ends = siblings.map(child => {
      expect(positions[child.id].y).toBeGreaterThan(positions.left.y + 56)
      const { path } = routes[isA(child.id, 'focus').id]
      expect(boxes.some(box => crosses(path, box))).toBe(false)
      return JSON.stringify(trace(path).at(-1))
    })
    expect(new Set(ends).size).toBe(1)
  })

  it('leaves room for reciprocal labels and respects manual directions around the focus', async () => {
    const nodes = [{ ...node('focus'), isCenter: true }, node('peer')]
    const edges = [{ ...edge('focus', 'peer', 'urn:uses'), label: 'uses' }, { ...edge('peer', 'focus', 'urn:usedBy'), label: 'is used by' }]
    const positions = await layoutDiagram(nodes, edges, { 'urn:uses': 'left' })
    expect(positions.peer.x + 120).toBeLessThan(positions.focus.x)
    const routes = routeDiagramEdges(cardsAt(nodes, edges, positions), edges)
    expect(Math.abs(routes[edges[0].id].label.y - routes[edges[1].id].label.y)).toBeGreaterThan(14)
  })

  it('reserves space for the multiplicity at either end of a link', async () => {
    const link = { ...named('a', 'b', 'is assigned to'), sourceCardinalityLabel: '[1]' }, both = { ...link, cardinalityLabel: '[0..*]' }
    // Beside and below each other, also in a one-step view.
    for (const direction of ['right', 'down'] as const) for (const isCenter of [false, true]) {
      const nodes = [{ ...node('a'), isCenter }, node('b')], gaps: number[] = []
      for (const e of [{ ...link, sourceCardinalityLabel: undefined }, link, both]) {
        const boxes = cardsAt(nodes, [e], await layoutDiagram(nodes, [e], { [e.property!]: direction })), [a, b] = boxes
        const { [e.id]: route } = routeDiagramEdges(boxes, [e]), written = texts(e, route)
        expect(overlap([...boxes, ...written])).toBe(false)
        expect(written.every(text => isOnLine(route.path, text))).toBe(true)
        gaps.push(direction === 'right' ? b.x - a.x - a.width : b.y - a.y - a.height)
      }
      expect(gaps[1]).toBeGreaterThan(gaps[0])
      expect(gaps[2]).toBeGreaterThan(gaps[1])
    }
  })

  it('places superclasses above subclasses, wholes above parts, and others left to right or top to bottom', async () => {
    const nodes = ['child', 'parent', 'provider', 'part'].map(node)
    const pos = await layoutDiagram(nodes, [edge('child', 'parent', subclass), edge('parent', 'part', 'urn:hasPart'), edge('child', 'provider', 'urn:uses')])
    expect(pos.child.y).toBeGreaterThan(pos.parent.y + 56)
    expect(pos.part.y).toBeGreaterThan(pos.parent.y + 56)
    expect(pos.provider.x > pos.child.x + 120 || pos.provider.y > pos.child.y + 56).toBe(true)
  })

  it('arranges a large diagram in the shape of the canvas', async () => {
    const nodes = Array.from({ length: 40 }, (_, i) => node(`n${i}`))
    const edges = nodes.slice(1).map((n, i) => edge(nodes[Math.floor(i / 2)].id, n.id, 'urn:uses'))
    const ratio = async (width: number, height: number) => {
      const boxes = cardsAt(nodes, edges, await layoutDiagram(nodes, edges, {}, { width, height }))
      expect(overlap(boxes)).toBe(false)
      const span = (at: 'x' | 'y', size: 'width' | 'height') => Math.max(...boxes.map(b => b[at] + b[size])) - Math.min(...boxes.map(b => b[at]))
      return span('x', 'width') / span('y', 'height')
    }
    expect(await ratio(1600, 700)).toBeGreaterThan(1.3 * await ratio(700, 1000))
  })

  it('puts cards without links together below the others', async () => {
    const nodes = ['alone', 'a', 'lonely', 'b', 'single'].map(node), edges = [edge('a', 'b', 'urn:uses')]
    const positions = await layoutDiagram(nodes, edges), boxes = cardsAt(nodes, edges, positions)
    expect(overlap(boxes)).toBe(false)
    const bottom = Math.max(...boxes.filter(b => ['a', 'b'].includes(b.id)).map(b => b.y + b.height))
    for (const id of ['alone', 'lonely', 'single']) expect(positions[id].y).toBeGreaterThan(bottom)
    expect(Object.keys(await layoutDiagram([node('alone')], []))).toEqual(['alone'])
  })

  it('keeps the space for loops free when a superclass is added above', async () => {
    const loops = ['elects', 'nominates', 'designates', 'replaces'].map(p => edge('role', 'role', `urn:${p}`))
    const nodes = ['role', 'period', 'agent'].map(node), edges = [...loops, edge('role', 'period', 'urn:during'), isA('role', 'agent')]
    const positions: Positions = { role: { x: 0, y: 0 }, period: { x: 300, y: 0 } }
    Object.assign(positions, await extendLayout(nodes, edges, {}, positions, nodes.slice(0, 2)))
    const boxes = cardsAt(nodes, edges, positions), routes = routeDiagramEdges(boxes, edges), [role, , agent] = boxes
    expect(agent.y + agent.height).toBeLessThan(role.y)
    for (const { id } of loops) {
      expect(Math.min(...trace(routes[id].path).map(p => p.y))).toBeLessThan(role.y - 10)
      for (const box of boxes) expect(crosses(routes[id].path, box)).toBe(false)
    }
  })

  it('honors predicate-specific reverse directions and tolerates conflicting ones', async () => {
    const nodes = ['a', 'b', 'c'].map(node), relation = 'urn:rel'
    const pos = await layoutDiagram(nodes, [edge('a', 'b', relation)], { [relation]: 'left' })
    expect(pos.b.x + 120).toBeLessThan(pos.a.x)
    const cycle = [edge('a', 'b', relation), edge('b', 'c', relation), edge('c', 'a', relation)]
    const first = await layoutDiagram(nodes, cycle, { [relation]: 'up' })
    expect(await layoutDiagram(nodes, cycle, { [relation]: 'up' })).toEqual(first)
    expect(overlap(nodes.map(n => ({ ...n, ...first[n.id] })))).toBe(false)
    expect(await layoutDiagram([], [])).toEqual({})
  })

  it('honors source-to-target preferences between siblings with different sizes', async () => {
    const nodes = ['a', 'b', 'p'].map(node)
    nodes[0].width *= 2
    const result = await layoutDiagram(nodes, [edge('a', 'p', subclass), edge('b', 'p', subclass), edge('b', 'a', 'urn:uses')])
    expect(result.b.x + 120).toBeLessThan(result.a.x)
    expect(result.b.y).toBe(result.a.y)
  })

  it('gives up a preferred direction rather than spreading a diagram out', async () => {
    const others = Array.from({ length: 24 }, (_, i) => node(String(i))), nodes = [node('hub'), ...others]
    const edges = others.map(n => ({ ...edge('hub', n.id, 'urn:uses'), label: 'uses' }))
    const above = (pos: Positions) => others.filter(n => pos[n.id].y + 56 < pos.hub.y).length
    const pos = await layoutDiagram(nodes, edges, { 'urn:uses': 'up' })
    expect(above(pos)).toBeGreaterThan(above(await layoutDiagram(nodes, edges)))
    expect(above(pos)).toBeLessThan(24)
    const boxes = nodes.map(n => ({ ...n, ...pos[n.id] }))
    expect(overlap(boxes)).toBe(false)
    // All cards in one row above the hub would need 3,600.
    expect(Math.max(...boxes.map(b => b.x + b.width)) - Math.min(...boxes.map(b => b.x))).toBeLessThan(1800)
  })
})

describe('changes to an arranged diagram', () => {
  const nodes = ['a', 'b', 'c'].map(node)
  const current = { a: { x: 0, y: 0 }, b: { x: 410, y: 37 }, c: { x: -15, y: 300 } }
  const edges = [edge('a', 'b', 'urn:uses'), edge('a', 'c', 'urn:uses')]
  const place = (list: LayoutNode[], positions: Positions) => list.map(n => ({ ...n, ...positions[n.id] }))

  it('finds space for a new card close to its neighbors without moving the others', async () => {
    const all = [...nodes, node('new')]
    const changes = await extendLayout(all, [...edges, edge('new', 'b', 'urn:uses'), edge('c', 'new', 'urn:uses')], {}, current, nodes)
    expect(Object.keys(changes)).toEqual(['new'])
    const boxes = place(all, { ...current, ...changes }), [a, b, c, added] = boxes
    expect(overlap(boxes)).toBe(false)
    for (const other of [b, c]) expect(Math.hypot(center(other).x - center(added).x, center(other).y - center(added).y)).toBeLessThan(420)
    expect(a).toMatchObject(current.a)
    expect(await extendLayout(nodes, edges, {}, current, nodes)).toEqual({})
  })

  it('places many new subclasses on a shared line below their superclass', async () => {
    const children = Array.from({ length: 5 }, (_, i) => node('child' + i)), all = [...nodes, ...children]
    const links = [...edges, ...children.map(n => isA(n.id, 'b'))]
    const changes = await extendLayout(all, links, {}, current, nodes)
    expect(Object.keys(changes).sort()).toEqual(children.map(n => n.id))
    const boxes = cardsAt(all, links, { ...current, ...changes }), routes = routeDiagramEdges(boxes, links)
    expect(overlap(boxes)).toBe(false)
    expect(new Set(children.map(n => JSON.stringify(trace(routes[isA(n.id, 'b').id].path).at(-1)))).size).toBe(1)
  })

  it('only moves cards that a grown one would cover', async () => {
    const positions = { ...current, b: { x: 150, y: 0 } }, grown = { ...nodes[0], width: 200, height: 120 }
    const changes = await extendLayout([grown, nodes[1], nodes[2]], edges, {}, positions, nodes)
    expect(Object.keys(changes).sort()).toEqual(['a', 'b'])
    // The title stays in the middle of its old place.
    expect(changes.a).toEqual({ x: -40, y: 0 })
    expect(changes.b.x).toBeGreaterThan(160)
  })

  it('keeps the space for labels beside a grown card, as far as they had it', async () => {
    const cards = ['top', 'middle', 'bottom', 'left', 'right'].map(node)
    const links = [isA('middle', 'top'), isA('bottom', 'middle'), named('left', 'middle', 'is moored at'), named('middle', 'right', 'is declared to the office of')]
    // The link to the right has never had enough space for its label.
    const before = { top: { x: 0, y: 0 }, middle: { x: 0, y: 110 }, bottom: { x: 0, y: 220 }, left: { x: -240, y: 110 }, right: { x: 190, y: 110 } }
    const grow = async (sizes: Record<string, Partial<LayoutNode>>) => {
      const all = cards.map(n => ({ ...n, ...sizes[n.id] })), changes = await extendLayout(all, links, {}, before, cards)
      const boxes = cardsAt(all, links, { ...before, ...changes }), routes = routeDiagramEdges(boxes, links)
      return { changes, hidden: overlap(boxes) || overlap([...boxes, ...links.slice(0, 3).flatMap(e => texts(e, routes[e.id]))]) }
    }
    const unfolded = await grow({ top: { width: 170, height: 250 } })
    expect(unfolded.hidden).toBe(false)
    expect(unfolded.changes.top).toEqual({ x: -25, y: 0 })
    expect(Object.keys(unfolded.changes).sort()).toEqual(['bottom', 'middle', 'top'])
    // Cards beside each other stay so, and nothing moves as long as the labels fit.
    const wider = await grow({ middle: { width: 300 } })
    expect(wider.hidden).toBe(false)
    expect(Object.values(wider.changes).map(p => p.y)).toEqual([110, 110, 110])
    expect(await grow({ middle: { width: 150, height: 64 } })).toEqual({ changes: { middle: { x: -15, y: 110 } }, hidden: false })
    // A small card does not get stuck between others that grow at the same time.
    expect((await grow({ top: { height: 161 }, left: { width: 200 }, right: { width: 200 }, bottom: { width: 160, height: 140 } })).hidden).toBe(false)
  })

  it('returns a card to its previous place unless that has been taken', async () => {
    const shown = nodes.slice(0, 2)
    expect(await extendLayout(nodes, edges, {}, current, shown)).toEqual({})
    const taken = { ...current, b: { x: 20, y: 310 } }, changes = await extendLayout(nodes, edges, {}, taken, shown)
    expect(Object.keys(changes)).toEqual(['c'])
    expect(overlap(place(nodes, { ...taken, ...changes }))).toBe(false)
  })

  it('extends a card for its connections as far as others leave space', () => {
    const busy = { ...node('a'), height: 180, contentHeight: 56 }, far = { a: { x: 0, y: 0 }, b: { x: 0, y: 400 }, c: { x: 300, y: 0 } }
    const [free] = cardsAt([busy, nodes[1], nodes[2]], edges, far)
    expect([free.y, free.height]).toEqual([-62, 180])
    const [limited, below] = cardsAt([busy, nodes[1], nodes[2]], edges, { ...far, b: { x: 0, y: 130 } })
    expect(limited.y + limited.height / 2).toBe(28)
    expect(limited.height).toBeGreaterThan(56)
    expect(below.y - limited.y - limited.height).toBeGreaterThanOrEqual(50)
  })
})

describe('edge routing', () => {
  const source = { ...node('a'), x: 0, y: 0 }, target = { ...node('b'), x: 480, y: 0 }
  const line = edge('a', 'b', 'urn:uses')
  it('reserves the full height of an indirect label beside a parallel relationship', async () => {
    const nodes = [node('a'), node('b')]
    const direct = { ...line, label: 'has open date' }
    const labelLines = ['has account,', 'which has investment or deposit,', 'which is held by']
    const path = { id: 'via', source: 'a', target: 'b', kind: 'derived', label: labelLines.join(' '), labelLines }
    const edges = [direct, path]
    const boxes = cardsAt(nodes, edges, await layoutDiagram(nodes, edges))
    const routes = routeDiagramEdges(boxes, edges)
    const area = (at: { x: number; y: number }, width: number, height: number, id = '') => ({ id, x: at.x - width / 2, y: at.y - height / 2, width, height })
    const labels = [area(routes.via.label, Math.max(...labelLines.map(l => l.length)) * 5.5, 42), area(routes[direct.id].label, 72, 14)]
    expect(overlap([...boxes, ...labels])).toBe(false)
  })

  it('finds a place for every label when links are close to each other', () => {
    const free = (boxes: LayoutBox[], edges: LayoutEdge[]) => {
      const routes = routeDiagramEdges(boxes, edges), written = edges.flatMap(e => texts(e, routes[e.id]))
      return { cards: !boxes.some(box => written.some(text => overlap([box, text]))), all: !overlap([...boxes, ...written]) }
    }
    const at = (id: string, x: number, y: number) => ({ ...node(id), x, y })
    // Both links cross in the middle of four cards.
    const square = [at('a', 0, 0), at('b', 180, 0), at('c', 0, 110), at('d', 180, 110)]
    expect(free(square, [named('a', 'd', 'is moored at'), named('b', 'c', 'depends on')]).all).toBe(true)
    expect(free(square, ['applies to', 'is part of'].flatMap(label => [named('a', 'd', label), named('b', 'c', label)])).all).toBe(true)
    // Names stay on one line, however long they are.
    const columns = [at('a', 0, 0), at('b', 0, 160), at('c', 190, 0), at('d', 190, 160)]
    expect(free(columns, [named('a', 'b', 'is the last port of call before arrival at'), named('c', 'd', 'has an agreement on storage space with')]).all).toBe(true)
    // The least space below a tall card is enough for a name between two multiplicities. With even less, these still stand at their own ends.
    const counted = { ...named('a', 'b', 'uses'), cardinalityLabel: '[0..*]', sourceCardinalityLabel: '[1]' }
    for (const gap of [50, 44]) {
      const near = [at('a', 0, 0), at('b', 8, 56 + gap)], { [counted.id]: route } = routeDiagramEdges(near, [counted])
      expect(free(near, [counted]).all).toBe(true)
      expect(texts(counted, route).every(text => isOnLine(route.path, text))).toBe(gap === 50)
      expect(route.cardinality!.y).toBeGreaterThan(route.sourceCardinality!.y)
    }
    // With too little space, labels rather cover each other than disappear under a card.
    const close = [at('a', 0, 0), at('b', 0, 76)], links = ['is moored at', 'is loaded at', 'is assigned to'].map(label => named('a', 'b', label))
    expect(free(close, links)).toEqual({ cards: true, all: false })
    expect(free([at('a', 0, 0), at('b', 8, 69)], [counted])).toEqual({ cards: true, all: false })
  })

  it('reports the area that a line and everything written on it cover', () => {
    const loop = { ...named('a', 'a', 'is the next port of call after'), cardinalityLabel: '[0..1]' }
    const link = { ...named('a', 'c', 'is declared to the office of'), cardinalityLabel: '[1]', sourceCardinalityLabel: '[0..*]' }
    const boxes = [source, { ...node('c'), x: 0, y: 200 }], routes = routeDiagramEdges(boxes, [loop, link])
    for (const e of [loop, link]) {
      const { path, area } = routes[e.id], written = texts(e, routes[e.id])
      const xs = [...trace(path).map(p => p.x), ...written.flatMap(t => [t.x, t.x + t.width])], ys = [...trace(path).map(p => p.y), ...written.flatMap(t => [t.y, t.y + t.height])]
      // A little more is reserved for a text than it covers.
      for (const [covered, reserved] of [[Math.min(...xs), area.x], [Math.min(...ys), area.y]]) expect([covered - reserved >= 0, covered - reserved < 16]).toEqual([true, true])
      for (const [covered, reserved] of [[Math.max(...xs), area.x + area.width], [Math.max(...ys), area.y + area.height]]) expect([reserved - covered >= 0, reserved - covered < 16]).toEqual([true, true])
    }
    // The name is wider than the cards.
    expect(routes[link.id].area.x).toBeLessThan(-5)
  })

  it('recomputes a clear path when any node is dragged across the route', () => {
    const block = { ...node('c'), x: 220, y: 140 }
    const original = routeDiagramEdges([source, target, block], [line])[line.id].path
    const moved = { ...block, y: 0 }
    expect(crosses(original, moved)).toBe(true)
    const routed = routeDiagramEdges([source, target, moved], [line])[line.id].path
    expect(crosses(routed, moved)).toBe(false)
    const dragged = routeDiagramEdges([source, { ...target, y: 200 }, moved], [line])[line.id].path
    expect(crosses(dragged, moved)).toBe(false)
    expect(dragged).not.toBe(routed)
  })

  it('draws every connection as a smooth curve, also around an obstacle', () => {
    for (const y of [-160, -60, 0, 64, 180]) for (const x of [150, 240, 330]) {
      const boxes = [source, { ...target, y: 120 }, { ...node('block'), x, y }, { ...node('other'), x: x - 60, y: y + 90 }]
      const { path } = routeDiagramEdges(boxes, [line])[line.id]
      expect(path).toMatch(/^M\S+( C\S+ \S+ \S+)+$/)
      expect(boxes.some(box => crosses(path, box))).toBe(false)
      expect(sharpestTurn(path)).toBeLessThan(45)
    }
  })

  it('separates parallel and reciprocal edges', () => {
    const edges = [line, edge('b', 'a', 'urn:references'), edge('a', 'b', 'urn:joins')]
    const routes = routeDiagramEdges([source, target], edges)
    const y = edges.map(e => [trace(routes[e.id].path)[0], trace(routes[e.id].path).at(-1)!].find(p => p.x === 120)?.y)
    expect(new Set(y).size).toBe(3)
  })

  it('draws loops around each other, at a corner of their card that has space', () => {
    const loops = [edge('a', 'a', 'urn:precedes'), edge('a', 'a', 'urn:follows')]
    for (const boxes of [[source, target], [source, target, { ...node('above'), x: 60, y: -82 }]]) {
      const routes = routeDiagramEdges(boxes, [line, ...loops]), paths = loops.map(l => routes[l.id].path)
      for (const path of paths) {
        expect(Math.max(...trace(path).map(p => p.x))).toBeGreaterThan(130)
        expect(sharpestTurn(path)).toBeLessThan(45)
        expect(boxes.some(box => crosses(path, box))).toBe(false)
        expect(meet(path, routes[line.id].path)).toBe(false)
      }
      expect(meet(paths[0], paths[1])).toBe(false)
    }
  })

  it('finds another corner for loops that a card would hide', () => {
    const loops = ['elects', 'nominates', 'designates', 'replaces'].map(p => edge('a', 'a', `urn:${p}`))
    const above: LayoutBox = { ...node('above'), x: -60, y: -90 }
    const routes = routeDiagramEdges([source, target, above], [line, ...loops, edge('above', 'a', 'urn:plays')])
    for (const { id } of loops) for (const box of [source, target, above]) expect(crosses(routes[id].path, box)).toBe(false)
  })

  it('docks connections on an ellipse, with the cardinality next to it', () => {
    const oval: LayoutBox = { ...target, y: 120, shape: 'ellipse' }
    const parallel = { ...edge('a', 'b', 'urn:other'), cardinalityLabel: '[1]' }
    const routes = routeDiagramEdges([source, oval], [line, parallel]), { path, cardinality } = routes[parallel.id]
    expect(path).not.toBe(routes[line.id].path)
    const { x, y } = trace(path).at(-1)!
    expect(((x - oval.x - 60) / 60) ** 2 + ((y - oval.y - 28) / 28) ** 2).toBeCloseTo(1)
    expect(Math.hypot(cardinality!.x - x, cardinality!.y - y)).toBeLessThan(65)
  })

  it('reads a link left to right or top to bottom if its property has an inverse', () => {
    const link = { ...edge('b', 'a', 'urn:has'), label: 'has', cardinalityLabel: '[1]' }, known = { ...link, inverse: { property: 'urn:of', label: 'is of' } }
    const route = (e: LayoutEdge, b = target) => routeDiagramEdges([source, b], [e])[e.id]
    expect(route(link)).toMatchObject({ text: 'has', reversed: false })
    const turned = route(known)
    expect(turned).toMatchObject({ text: 'is of', reversed: true })
    expect([trace(turned.path)[0].x, trace(turned.path).at(-1)!.x]).toEqual([120, 480])
    // The cardinality still counts the declared target.
    expect(turned.cardinality!.x).toBeLessThan(turned.label.x)
    expect(route(known, { ...target, x: -480 })).toMatchObject({ text: 'has', reversed: false })
    expect(route(known, { ...target, x: 0, y: 300 }).text).toBe('is of')
    expect(route(known, { ...target, x: 0, y: -300 }).text).toBe('has')
  })
})

describe('relationship preferences', () => {
  it('round-trips stored directions, ignores obsolete values and recovers from malformed storage', () => {
    expect(parsePreferences(JSON.stringify({ a: 'left', b: 'down', c: 1 }))).toEqual({ a: 'left', b: 'down' })
    expect(parsePreferences('broken')).toEqual({})
    expect(relationshipDirection({ property: subclass }, { [subclass]: 'left' })).toBe('left')
    expect(partDirection('urn:is-part-of')).toBe('part-to-whole')
    expect(partDirection('urn:hasPartyRole')).toBeUndefined()
  })

  it('applies a chosen direction to the inverse property the other way around', () => {
    const link = { property: 'urn:has', inverse: { property: 'urn:of', label: 'is of' } }
    expect(relationshipDirection(link, { 'urn:of': 'up' })).toBe('down')
    expect(relationshipDirection(link, { 'urn:of': 'up', 'urn:has': 'left' })).toBe('left')
    expect(relationshipDirection(link, {})).toBe('right')
  })

  it('rewards a chosen direction most, and leaves links free that can be read both ways', () => {
    const link = { property: 'urn:has' }, inverse = { property: 'urn:of', label: 'is of' }
    expect(directionBonus(link, {}).directions).toEqual(['right', 'down'])
    expect(directionBonus({ ...link, inverse }, {}).directions).toEqual([])
    expect(directionBonus({ ...link, inverse }, { 'urn:of': 'up' }).directions).toEqual(['down'])
    const values = [link, { property: 'urn:hasPart' }].map(l => directionBonus(l, {}).value)
    expect(values[0]).toBeLessThan(values[1])
    expect(values[1]).toBeLessThan(directionBonus(link, { 'urn:has': 'left' }).value)
  })
})
