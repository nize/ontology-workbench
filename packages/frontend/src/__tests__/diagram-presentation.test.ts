import { describe, expect, it } from "vitest"
import type { DiagramEdge, DiagramNode, DiagramResponse } from "@acme/shared"
import { keyRelationships, mergeNeighborhood, multiplicity, presentDiagram } from "../lib/diagram-presentation"

const node = (id: string, extra?: Partial<DiagramNode>): DiagramNode =>
  ({ id, iri: `urn:${id}`, label: id, isCenter: false, kind: "class", ...extra })
const edge = (source: string, target: string, property: string, kind: DiagramEdge["kind"]): DiagramEdge =>
  ({ id: [source, target, property].join("-"), source, target, property: `urn:${property}`, label: property, kind })
const graph: DiagramResponse = {
  center: "urn:whole", radius: 1, truncated: false,
  nodes: [node("whole", { isCenter: true }), node("part"), node("enum", { enumeration: true }), node("value", { kind: "individual" })],
  edges: [edge("part", "whole", "isPartOf", "some"), edge("value", "enum", "type", "instanceOf")],
}
function present(data: DiagramResponse, open: string[] = []) {
  return presentDiagram(data, new Set(), new Set(open), { cardinalities: true, compact: true }, new Set())
}

describe("diagram editing", () => {
  it("adds a neighborhood once and keeps the original focus", () => {
    const addition = { ...graph, center: "urn:part", nodes: [node("part", { isCenter: true }), node("detail")],
      edges: [edge("part", "detail", "related", "some")], truncated: true }
    const result = mergeNeighborhood(mergeNeighborhood(graph, addition), addition)
    expect(result.center).toBe(graph.center)
    expect(result.nodes.filter(n => n.isCenter).map(n => n.id)).toEqual(["whole"])
    expect(result.nodes).toHaveLength(5)
    expect(result.edges).toHaveLength(3)
    expect(result.truncated).toBe(true)
  })

  it("folds inverse parts under their wholes and enumeration values under their classifier", () => {
    const { nodes, edges } = present(graph)
    expect(nodes.map(n => n.id)).toEqual(["whole", "enum"])
    expect(nodes[0].rows[0]).toMatchObject({ iri: "urn:part", text: "Part · part [1..*]" })
    expect(nodes[1]).toMatchObject({ enumeration: true, rows: [{ iri: "urn:value", text: "value" }] })
    expect(edges).toHaveLength(0)
    const open = present(graph, ["whole"])
    expect(open.nodes.map(n => n.id)).toContain("part")
    expect(open.edges.map(e => e.id)).toEqual([graph.edges[0].id])
  })

  it("retains a member with other visible relationships", () => {
    const result = present({ ...graph, edges: [...graph.edges, edge("part", "enum", "classifiedBy", "some")] })
    expect(result.nodes.map(n => n.id)).toContain("part")
    expect(result.nodes[0].rows).toEqual([])
    expect(result.edges.map(e => e.label)).toEqual(["isPartOf", "classifiedBy"])
    expect(result.edges[1].cardinalityLabel).toBe("[1..*]")
  })

  it("toggles multiplicity on fields and edges without changing the model", () => {
    const data = { ...graph, nodes: [node("whole", { attributes: [{ property: "urn:cost", label: "cost", kind: "exact", cardinality: 0 }] }), ...graph.nodes.slice(1)] }
    const result = presentDiagram(data, new Set(), new Set(["whole"]), { cardinalities: false, compact: true }, new Set())
    expect(result.nodes[0].rows[0].text).toBe("cost")
    expect(result.edges[0].label).toBe("isPartOf")
    expect(result.edges[0].cardinalityLabel).toBeUndefined()
    expect(multiplicity({ kind: "exact", cardinality: 0 })).toBe("0")
    expect(multiplicity({ kind: "hasValue" })).toBe("1..*")
  })

  it("keeps all nodes and edges with no inline fields or controls outside compact mode", () => {
    const data: DiagramResponse = { ...graph, nodes: [node("whole", { attributes: [
      { property: "urn:own", label: "Own", kind: "domainRange" },
      { property: "urn:shared", label: "Shared", kind: "domainRange", inheritedFrom: "urn:parent" },
    ] }), ...graph.nodes.slice(1)] }
    const view = presentDiagram(data, new Set(), new Set(["whole"]), { cardinalities: true, compact: false }, new Set())
    expect(view.nodes.map(n => n.id)).toEqual(data.nodes.map(n => n.id))
    expect(view.edges.map(e => e.id)).toEqual(data.edges.map(e => e.id))
    expect(view.nodes.every(n => !n.rows.length && !n.foldLabel && !n.moreLabel)).toBe(true)
    expect(view.nodes.find(n => n.kind === "individual")?.shape).toBe("ellipse")
    expect(view.edges[0]).toMatchObject({ label: "isPartOf", cardinalityLabel: "[1..*]" })
    const compact = present(data)
    expect(compact.nodes[0].rows.map(r => r.text)).toEqual(["Part · part [1..*]", "Own", "Shared"])
    expect(compact.nodes[0].rows[2].provenance).toBe("urn:parent")
    expect(present(data, ["whole"]).nodes[0].rows.map(r => r.text)).toEqual(["Own", "Shared"])
  })

  it("only groups individuals belonging to enumerations or classifiers", () => {
    const data = { ...graph, nodes: graph.nodes.map(n => n.id === "enum" ? node("enum") : n) }
    const ordinary = present(data)
    expect(ordinary.nodes.find(n => n.id === "value")?.shape).toBe("ellipse")
    expect(ordinary.edges.map(e => e.kind)).toEqual(["instanceOf"])
    data.nodes[2].classifier = true
    expect(present(data).nodes.find(n => n.id === "enum")?.rows).toMatchObject([{ iri: "urn:value" }])
  })

  it("keeps focused, expanded and shared parts connected to their owners", () => {
    const parts = [edge("whole", "part", "hasPart", "some")]
    const shared = present({ ...graph, edges: [...parts, edge("enum", "part", "hasPart", "some")] })
    expect(shared.edges).toHaveLength(2)
    expect(shared.nodes.every(n => !n.rows.length)).toBe(true)
    const focused = present({ ...graph, center: "urn:part", nodes: graph.nodes.map(n => ({ ...n, isCenter: n.id === "part" })) })
    expect(focused.edges.map(e => e.label)).toEqual(["isPartOf"])
    const expanded = presentDiagram(graph, new Set(), new Set(), { cardinalities: false, compact: true }, new Set(["part"]))
    expect(expanded.edges.map(e => e.label)).toEqual(["isPartOf"])
  })

  it("can show a long list inline independently of moving members onto the canvas", () => {
    const parts = Array.from({ length: 6 }, (_, i) => node("part" + i))
    const data = { ...graph, nodes: [graph.nodes[0], ...parts], edges: parts.map(n => edge("whole", n.id, "hasPart", "some")) }
    const short = present(data)
    expect(short.nodes[0].rows).toHaveLength(4)
    expect(short.nodes[0].moreLabel).toBe("Show 2 more")
    const full = presentDiagram(data, new Set(), new Set(), { cardinalities: true, compact: true }, new Set(), new Set(["whole"]))
    expect(full.nodes).toHaveLength(1)
    expect(full.nodes[0].rows).toHaveLength(6)
    expect(full.nodes[0].foldLabel).toBe("Show as nodes")
    expect(present(data, ["whole"]).nodes).toHaveLength(7)
  })

  it("reads key relationships in their declared direction and uses only visible declarations", () => {
    const data: DiagramResponse = { ...graph, nodes: ["loan", "amount", "bond", "issuer", "unit"].map(id => node(id)), edges: [
      edge("loan", "amount", "principal", "some"), edge("amount", "unit", "currency", "some"),
      edge("bond", "issuer", "issued by", "some"),
    ] }
    const view = presentDiagram(data, new Set(), new Set(), { cardinalities: true, compact: false }, new Set())
    const derived = { ...view.edges[0], id: "via", kind: "derived" }
    const inherited = { ...view.edges[1], id: "inherited", inheritedFrom: "urn:parent" }
    const examples = keyRelationships(view.nodes, [derived, inherited, ...view.edges])
    expect(examples.map(({ source, edge, target }) => [source.label, edge.label, target.label])).toEqual([
      ["loan", "principal", "amount"], ["bond", "issued by", "issuer"], ["amount", "currency", "unit"],
    ])
    expect(keyRelationships(view.nodes.filter(n => n.id === "loan"), view.edges)).toEqual([])
  })
})
