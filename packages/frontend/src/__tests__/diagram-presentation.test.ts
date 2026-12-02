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
    const result = presentDiagram(data, new Set(), new Set(["whole"]), { cardinalities: false, uml: false }, new Set())
    expect(result.nodes[0].rows[0].text).toBe("cost")
    expect(result.edges[0].label).toBe("isPartOf")
    expect(result.edges[0].cardinalityLabel).toBeUndefined()
    expect(multiplicity({ kind: "exact", cardinality: 0 })).toBe("0")
    expect(multiplicity({ kind: "hasValue" })).toBe("1..*")
  })

  it("uses compact graph nodes while keeping inherited fields visible and declared fields accessible", () => {
    const data: DiagramResponse = { ...graph, nodes: [node("whole", { attributes: [
      { property: "urn:own", label: "Own", kind: "domainRange" },
      { property: "urn:shared", label: "Shared", kind: "domainRange", inheritedFrom: "urn:parent" },
    ] }), ...graph.nodes.slice(1)] }
    const view = (open: string[]) => presentDiagram(data, new Set(), new Set(open), { cardinalities: true, uml: false }, new Set())
    const compact = view([])
    expect(compact.nodes[0].rows).toEqual([{ text: "Shared", provenance: "urn:parent", iri: undefined }])
    expect(compact.nodes[0].foldLabel).toBe("+1 field")
    expect(compact.nodes.find(n => n.kind === "individual")).toMatchObject({ shape: "ellipse", rows: [] })
    expect(compact.nodes[0].width).toBeLessThan(present(data).nodes.find(n => n.id === "whole")!.width)
    expect(view(["whole"]).nodes[0].rows.map(r => r.text)).toEqual(["Own", "Shared"])
    expect(compact.edges[0]).toMatchObject({ label: "isPartOf", cardinalityLabel: "[1..*]" })
    const pitch = (open: boolean) => presentDiagram({ ...data, center: "", overviewMethod: "pitch" }, new Set(),
      new Set(open ? ["whole"] : []), { cardinalities: true, uml: false }, new Set()).nodes[0]
    expect(pitch(false)).toMatchObject({ rows: [], foldLabel: "2 fields" })
    expect(pitch(true).rows).toEqual(view(["whole"]).nodes[0].rows)
  })

  it("reads key relationships in their declared direction and uses only visible declarations", () => {
    const data: DiagramResponse = { ...graph, nodes: ["loan", "amount", "bond", "issuer", "unit"].map(id => node(id)), edges: [
      edge("loan", "amount", "principal", "some"), edge("amount", "unit", "currency", "some"),
      edge("bond", "issuer", "issued by", "some"),
    ] }
    const view = presentDiagram(data, new Set(), new Set(), { cardinalities: true, uml: false }, new Set())
    const derived = { ...view.edges[0], id: "via", kind: "derived" }
    const inherited = { ...view.edges[1], id: "inherited", inheritedFrom: "urn:parent" }
    const examples = keyRelationships(view.nodes, [derived, inherited, ...view.edges])
    expect(examples.map(({ source, edge, target }) => [source.label, edge.label, target.label])).toEqual([
      ["loan", "principal", "amount"], ["bond", "issued by", "issuer"], ["amount", "currency", "unit"],
    ])
    expect(keyRelationships(view.nodes.filter(n => n.id === "loan"), view.edges)).toEqual([])
  })
})
