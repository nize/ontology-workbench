import { describe, expect, it } from 'vitest'
import { layoutDiagram, routeDiagramEdges, type LayoutBox, type LayoutEdge } from '../lib/diagram-layout'
import { parsePreferences, partDirection, relationshipDirection } from '../lib/relationship-preferences'

const node = (id: string) => ({ id, width: 120, height: 56 })
const edge = (source: string, target: string, property: string): LayoutEdge => ({ id: `${source}/${property}/${target}`, source, target, property })
const subclass = 'http://www.w3.org/2000/01/rdf-schema#subClassOf'

describe('layered placement', () => {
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
