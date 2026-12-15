import { describe, expect, it } from 'vitest'
import { layoutDiagram, routeDiagramEdges, type LayoutBox, type LayoutEdge } from '../lib/diagram-layout'
import { parsePreferences, partDirection, relationshipDirection } from '../lib/relationship-preferences'

const node = (id: string) => ({ id, width: 120, height: 56 })
const edge = (source: string, target: string, property: string): LayoutEdge => ({ id: `${source}/${property}/${target}`, source, target, property })
const subclass = 'http://www.w3.org/2000/01/rdf-schema#subClassOf'

describe('layered placement', () => {
  it('uses the space below the side columns for a wide one-step hierarchy', async () => {
    const focus = { ...node('focus'), isCenter: true }
    const siblings = Array.from({ length: 8 }, (_, i) => node('child' + i))
    const nodes = [focus, node('parent'), node('left'), node('right'), ...siblings]
    const edges = [
      ...siblings.map(n => ({ ...edge(n.id, focus.id, subclass), kind: 'subClassOf', label: 'subclass of' })),
      edge(focus.id, 'parent', subclass), edge('left', focus.id, 'urn:uses'), edge(focus.id, 'right', 'urn:uses'),
    ]
    const positions = await layoutDiagram(nodes, edges, {}, 'graph')
    const boxes = nodes.map(n => ({ ...n, ...positions[n.id] }))
    const width = Math.max(...boxes.map(b => b.x + b.width)) - Math.min(...boxes.map(b => b.x))
    expect(width).toBeLessThan(600)
    expect(positions.parent.y).toBeLessThan(positions.focus.y)
    expect(positions.left.x).toBeLessThan(positions.focus.x)
    expect(positions.right.x).toBeGreaterThan(positions.focus.x)
    const paths = routeDiagramEdges(boxes, edges, {}, 'graph')
    for (const child of siblings) {
      expect(positions[child.id].y).toBeGreaterThan(positions.left.y + 56)
      const { path } = paths[edge(child.id, focus.id, subclass).id]
      expect(path).toContain(' L')
      expect(boxes.some(box => crosses(path, box))).toBe(false)
    }
  })

  it('leaves room for reciprocal labels and respects manual directions around the focus', async () => {
    const nodes = [{ ...node('focus'), isCenter: true }, node('peer')]
    const edges = [{ ...edge('focus', 'peer', 'urn:uses'), label: 'uses' },
      { ...edge('peer', 'focus', 'urn:usedBy'), label: 'is used by' }]
    const positions = await layoutDiagram(nodes, edges, { 'urn:uses': 'left' }, 'graph')
    expect(positions.peer.x + 120).toBeLessThan(positions.focus.x)
    const routes = routeDiagramEdges(nodes.map(n => ({ ...n, ...positions[n.id] })), edges, {}, 'graph')
    expect(Math.abs(routes[edges[0].id].label.y - routes[edges[1].id].label.y)).toBeGreaterThan(14)
  })

  it('places superclasses above subclasses, wholes above parts, and ordinary labels left to right', async () => {
    const nodes = ['child', 'parent', 'provider', 'part'].map(node)
    const edges = [edge('child', 'parent', subclass), edge('parent', 'part', 'urn:hasPart'), edge('child', 'provider', 'urn:uses')]
    const pos = await layoutDiagram(nodes, edges)
    expect(pos.child.y).toBeGreaterThan(pos.parent.y + 56)
    expect(pos.part.y).toBeGreaterThan(pos.parent.y + 56)
    expect(pos.provider.x).toBeGreaterThan(pos.child.x + 120)
  })

  it('honors predicate-specific reverse directions and tolerates conflicting constraints', async () => {
    const nodes = ['a', 'b', 'c'].map(node), relation = 'urn:rel'
    const pos = await layoutDiagram(nodes, [edge('a', 'b', relation)], { [relation]: 'left' })
    expect(pos.b.x + 120).toBeLessThan(pos.a.x)
    const cycle = [edge('a', 'b', relation), edge('b', 'c', relation), edge('c', 'a', relation)]
    const first = await layoutDiagram(nodes, cycle, { [relation]: 'up' })
    expect(await layoutDiagram(nodes, cycle, { [relation]: 'up' })).toEqual(first)
    expect(Object.keys(first).sort()).toEqual(['a', 'b', 'c'])
    expect(await layoutDiagram([], [])).toEqual({})
  })

  it('honors source-to-target preferences between siblings with different sizes', async () => {
    const nodes = ['a', 'b', 'p'].map(node)
    nodes[0].width *= 2
    const edges = [edge('a', 'p', subclass), edge('b', 'p', subclass), edge('b', 'a', 'urn:uses')]
    const result = await layoutDiagram(nodes, edges)
    expect(result.b.x + 120).toBeLessThan(result.a.x)
    expect(result.b.y).toBe(result.a.y)
  })
})

function points(path: string) {
  return path.split(' ').map((p) => p.slice(1).split(',').map(Number))
}
function crosses(path: string, box: LayoutBox) {
  const vertices = points(path)
  return vertices.some(([x, y], i) => {
    if (!i) return false
    const [px, py] = vertices[i - 1]
    return y === py ? y > box.y && y < box.y + box.height && Math.min(x, px) < box.x + box.width && Math.max(x, px) > box.x
      : x > box.x && x < box.x + box.width && Math.min(y, py) < box.y + box.height && Math.max(y, py) > box.y
  })
}

describe('edge routing', () => {
  const source = { ...node('a'), x: 0, y: 0 }, target = { ...node('b'), x: 480, y: 0 }
  const line = edge('a', 'b', 'urn:uses')
  it('reserves the full height of an indirect label beside a parallel relationship', async () => {
    const nodes = [node('a'), node('b')]
    const direct = { ...line, label: 'has open date' }
    const labelLines = ['has account,', 'which has investment or deposit,', 'which is held by']
    const path = { id: 'via', source: 'a', target: 'b', kind: 'derived', label: labelLines.join(' '), labelLines }
    const edges = [direct, path]
    const positions = await layoutDiagram(nodes, edges, {}, 'graph')
    const boxes = nodes.map(n => ({ ...n, ...positions[n.id] }))
    const routes = routeDiagramEdges(boxes, edges, {}, 'graph')
    const halfWidth = Math.max(...labelLines.map(line => line.length)) * 3 + 6
    const left = routes.via.label.x - halfWidth
    const right = routes.via.label.x + halfWidth
    expect(left).toBeGreaterThan(boxes[0].x + boxes[0].width)
    expect(right).toBeLessThan(routes[direct.id].label.x - 45)
    expect(routes[direct.id].label.x + 45).toBeLessThan(boxes[1].x)
  })

  it('recomputes a clear path when any node is dragged across the route', () => {
    const block = { ...node('c'), x: 220, y: 140 }
    const original = routeDiagramEdges([source, target, block], [line])[line.id].path
    const moved = { ...block, y: 0 }
    expect(crosses(original, moved)).toBe(true)
    const routed = routeDiagramEdges([source, target, moved], [line])[line.id].path
    expect(crosses(routed, moved)).toBe(false)
    expect(points(routed).at(-1)).toEqual([480, 28])
    const dragged = routeDiagramEdges([source, { ...target, y: 200 }, moved], [line])[line.id].path
    expect(points(dragged).at(-1)).toEqual([480, 228])
  })
  it('separates parallel and reciprocal edges and routes a loop outside its card', () => {
    const other = edge('b', 'a', 'urn:references'), parallel = edge('a', 'b', 'urn:joins'), loop = edge('a', 'a', 'urn:cycle')
    const routes = routeDiagramEdges([source, target], [line, other, parallel, loop])
    const y = [line, other, parallel].map((e) => points(routes[e.id].path).find(([x]) => x === 120)?.[1])
    expect(new Set(y).size).toBe(3)
    expect(crosses(routes[loop.id].path, source)).toBe(false)
    expect(points(routes[loop.id].path).length).toBeGreaterThan(2)
  })

  it('curves graph connections, docks them on an ellipse, and reroutes when a dragged node obstructs them', () => {
    const oval: LayoutBox = { ...target, y: 120, shape: 'ellipse' }
    const parallel = { ...edge('a', 'b', 'urn:other'), cardinalityLabel: '[1]' }
    const routes = routeDiagramEdges([source, oval], [line, parallel], {}, 'graph')
    const path = routes[parallel.id].path
    expect(path).toContain(' C')
    expect(path).not.toBe(routes[line.id].path)
    const [x, y] = path.split(' ').at(-1)!.split(',').map(Number)
    expect(((x - oval.x - 60) / 60) ** 2 + ((y - oval.y - 28) / 28) ** 2).toBeCloseTo(1)
    expect(Math.hypot(routes[parallel.id].cardinality!.x - x, routes[parallel.id].cardinality!.y - y)).toBeLessThan(65)
    const block = { ...node('block'), x: 240, y: 64 }
    const detour = routeDiagramEdges([source, oval, block], [line], {}, 'graph')[line.id].path
    expect(detour).not.toContain(' C')
    expect(crosses(detour, block)).toBe(false)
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
})
