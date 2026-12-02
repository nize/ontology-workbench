import { describe, expect, it } from "vitest"
import type { DiagramEdge, DiagramNode, DiagramResponse } from "@acme/shared"
import { mergeNeighborhood, multiplicity, presentDiagram } from "../lib/diagram-presentation"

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
  return presentDiagram(data, new Set(), new Set(open), { cardinalities: true, uml: true }, new Set())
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
    expect(nodes[1]).toMatchObject({ stereotype: "«enumeration»", rows: [{ iri: "urn:value", text: "value" }] })
    expect(edges).toHaveLength(0)
    const open = present(graph, ["whole"])
    expect(open.nodes.map(n => n.id)).toContain("part")
    expect(open.edges.map(e => e.id)).toEqual([graph.edges[0].id])
  })

  it("retains a member with other visible relationships", () => {
    const result = present({ ...graph, edges: [...graph.edges, edge("part", "enum", "classifiedBy", "some")] })
    expect(result.nodes.map(n => n.id)).toContain("part")
    expect(result.edges.map(e => e.label)).toEqual(["classifiedBy  [1..*]"])
  })

  it("toggles multiplicity on fields and edges without changing the model", () => {
    const data = { ...graph, nodes: [node("whole", { attributes: [{ property: "urn:cost", label: "cost", kind: "exact", cardinality: 0 }] }), ...graph.nodes.slice(1)] }
    const result = presentDiagram(data, new Set(), new Set(), { cardinalities: false, uml: false }, new Set())
    expect(result.nodes[0].rows[0].text).toBe("cost")
    expect(result.edges[0].label).toBe("isPartOf")
    expect(multiplicity({ kind: "exact", cardinality: 0 })).toBe("0")
    expect(multiplicity({ kind: "hasValue" })).toBe("1..*")
  })
})
