import { describe, expect, it } from "vitest"
import type { DiagramEdge, DiagramNode, DiagramResponse } from "@acme/shared"
import { addNeighbors, initialOmissions, keyRelationships, mergeNeighborhood, multiplicity, neighborCounts, presentDiagram, withoutOmissions } from "../lib/diagram-presentation"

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
  it("counts unseen neighbors once across the current diagram and one-step candidates", () => {
    const data = { ...graph, nodes: [node("a", { neighbors: { direct: ["b", "c"], inherited: ["d"] } }),
      node("b", { neighbors: { direct: ["a"], inherited: [] } }), node("c"), node("e")],
      edges: [edge("a", "b", "uses", "some"), edge("a", "c", "uses", "some"),
        edge("c", "a", "usedBy", "some"), edge("e", "a", "refersTo", "some"),
        edge("a", "a", "same", "some")] }
    const shown = new Set(["a", "b"])
    expect(neighborCounts(data, shown)).toEqual(new Map([["a", 3]]))
    expect(neighborCounts(data, shown, false)).toEqual(new Map([["a", 2]]))
    shown.add("c")
    shown.add("e")
    expect(neighborCounts(data, shown, false).size).toBe(0)
    shown.delete("b")
    expect(neighborCounts(data, shown).get("a")).toBe(2)
  })

  it("counts omitted nodes while treating compact members as already shown", () => {
    const data = { ...graph, edges: [...graph.edges, edge("whole", "enum", "uses", "some")] }
    const visible = present(withoutOmissions(data, new Set(["enum"])))
    expect(visible.nodes.some(n => n.id === "part")).toBe(false)
    expect(neighborCounts(data, visible.shownIds).get("whole")).toBe(1)
  })

  it("starts a large one-step neighborhood with the focus and eleven neighbors, preferring direct links", () => {
    const neighbors = Array.from({ length: 14 }, (_, i) => node(String(i)))
    const data = { ...graph, nodes: [...neighbors, graph.nodes[0]], edges: neighbors.map(n => ({
      ...edge("whole", n.id, "has", "some"), inheritedFrom: Number(n.id) < 5 ? "urn:owner" : undefined,
    })) }
    const omitted = initialOmissions(data)
    expect([...omitted]).toEqual(["2", "3", "4"])
    const limited = withoutOmissions(data, omitted)
    expect(limited.nodes).toHaveLength(12)
    expect(limited.nodes.find(n => n.isCenter)?.id).toBe("whole")
    expect(limited.edges).toHaveLength(11)
    expect(initialOmissions(limited).size).toBe(0)
    expect(initialOmissions({ ...data, radius: 2 }).size).toBe(0)
    expect(initialOmissions({ ...data, center: "", radius: 0 }).size).toBe(0)
    omitted.delete("3")
    expect(withoutOmissions(data, omitted).edges).toHaveLength(12)
    expect(withoutOmissions(data, new Set()).nodes).toHaveLength(15)
  })

  it("does not derive paths or compact rows through nodes that were never shown", () => {
    const owner = node("whole", { isCenter: true, attributes: [
      { kind: "some", property: "urn:has", label: "has", targetIri: "urn:part" },
    ] })
    const data = { ...graph, nodes: [owner, node("part"), node("end")],
      edges: [edge("whole", "part", "has", "some"), edge("part", "end", "owns", "some")] }
    const omitted = new Set(["part"])
    const initial = present(withoutOmissions(data, omitted))
    expect(initial.edges).toEqual([])
    expect(initial.nodes[0].rows).toEqual([])
    const hidden = presentDiagram(data, omitted, new Set(), { cardinalities: false, compact: true }, new Set())
    expect(hidden.edges[0].label).toBe("has part, which owns")
  })

  it("adds only selected neighbors and their links in either direction", () => {
    const addition = { ...graph, center: "urn:part", nodes: [node("part", { isCenter: true }), node("a"), node("b")],
      edges: [edge("a", "part", "incoming", "some"), edge("part", "b", "outgoing", "some")] }
    const partial = addNeighbors(graph, addition, new Set(["a"]))
    expect(partial.nodes.map(n => n.id)).toEqual([...graph.nodes.map(n => n.id), "a"])
    expect(partial.edges).toEqual([...graph.edges, addition.edges[0]])
    expect(addNeighbors(partial, addition, new Set(["a", "b"]))).toEqual(mergeNeighborhood(graph, addition))
  })

  it("filters inherited fields and links independently of paths through hidden nodes", () => {
    const inheritedFrom = "urn:parent"
    const data = { ...graph, nodes: [node("whole", { isCenter: true, attributes: [
      { property: "urn:cost", label: "Cost", kind: "some" as const, inheritedFrom },
    ] }), node("middle"), node("end")], edges: [
      { ...edge("whole", "end", "shared", "some"), inheritedFrom },
      edge("whole", "middle", "first", "some"), edge("middle", "end", "last", "some"),
    ] }
    const view = (showInherited: boolean, showIndirect: boolean) => presentDiagram(data, new Set(["middle"]),
      new Set(), { compact: true, cardinalities: false, showInherited, showIndirect }, new Set())
    expect(view(false, true).edges.map(e => e.kind)).toEqual(["derived"])
    expect(view(false, true).nodes[0].rows).toEqual([])
    expect(view(true, false).edges.map(e => e.label)).toEqual(["shared"])
    expect(view(true, false).nodes[0].rows[0].text).toBe("Cost")
    expect(view(false, false).edges).toEqual([])
    expect(view(false, false).nodes.map(n => n.id)).toEqual(["whole"])
    expect(view(false, true).nodes.map(n => n.id)).toEqual(["whole", "end"])
    expect(view(true, false).nodes.map(n => n.id)).toEqual(["whole", "end"])
    expect(view(true, true).edges).toHaveLength(2)
  })

  it("keeps the inherited close date until a visible subclass chain connects the two accounts", () => {
    const sub = (child: string, parent: string) => edge(child, parent, "subclass of", "subClassOf")
    const inheritedFrom = "urn:account"
    const transaction = node("transaction", { isCenter: true, attributes: [
      { label: "number", property: "urn:number", kind: "domainRange", inheritedFrom },
    ] })
    const deposit = node("deposit", { superclasses: ["urn:investment"] })
    const close = node("close date")
    const account = node("account")
    const inherited = { ...edge("transaction", "close date", "has close date", "min"), inheritedFrom }
    const declared = edge("account", "close date", "has close date", "min")
    const initial = { ...graph, center: transaction.iri, nodes: [transaction, deposit, close],
      edges: [sub("transaction", "deposit"), inherited] }
    const withAccount = addNeighbors(initial, { ...graph, center: close.iri, nodes: [close, account], edges: [declared] },
      new Set([account.id]))
    expect(present(withAccount).edges.map(e => e.id)).toContain(inherited.id)
    expect(present(withAccount).nodes[0].rows[0].provenance).toBe(inheritedFrom)
    const investment = node("investment", { superclasses: [account.iri] })
    const connected = addNeighbors(withAccount, { ...graph, center: deposit.iri, nodes: [deposit, investment],
      edges: [sub("deposit", "investment")] }, new Set([investment.id]))
    const view = present(connected)
    expect(view.edges.filter(e => e.kind === "subClassOf").map(e => [e.source, e.target])).toEqual([
      ["transaction", "deposit"], ["deposit", "investment"], ["investment", "account"],
    ])
    expect(view.edges.filter(e => e.label === "has close date").map(e => e.id)).toEqual([declared.id])
    expect(view.nodes[0].rows).toEqual([])
    const hidden = presentDiagram(connected, new Set(["investment"]), new Set(), { compact: true, cardinalities: false }, new Set())
    expect(hidden.edges.filter(e => e.label === "has close date").map(e => e.id)).toEqual([inherited.id, declared.id])
    expect(hidden.nodes[0].rows[0].provenance).toBe(inheritedFrom)
    expect(hidden.edges.find(e => e.kind === "derived")).toMatchObject({
      label: "subclass of", tooltip: "subclass of → investment → subclass of",
    })
  })

  it("names only the hidden concepts and wraps each relationship in order", () => {
    const data = { ...graph, nodes: ["customer", "account", "card", "merchant"].map(id => node(id)), edges: [
      edge("customer", "account", "owns", "some"), edge("account", "card", "has", "some"),
      edge("card", "merchant", "is accepted by", "some"),
    ] }
    const view = (ids: string[]) => presentDiagram(data, new Set(ids), new Set(), { compact: false, cardinalities: false }, new Set())
    expect(view(["account"]).edges.find(e => e.kind === "derived")).toMatchObject({
      label: "owns account, which has", labelLines: ["owns account,", "which has"],
    })
    expect(view(["account", "card"]).edges[0]).toMatchObject({
      label: "owns account, which has card, which is accepted by",
      labelLines: ["owns account,", "which has card,", "which is accepted by"],
    })
    data.nodes[1].label = "account at a financial institution"
    const long = view(["account", "card"]).edges[0]
    expect(long.labelLines!.join(" ")).toBe(long.label)
    expect(long.labelLines!.every(line => line.length <= 32)).toBe(true)
    data.nodes[1].label = "x".repeat(90)
    const identifier = view(["account"]).edges.find(e => e.kind === "derived")!
    expect(identifier.labelLines!.every(line => line.length <= 32)).toBe(true)
    expect(identifier.label).toBe(`owns ${data.nodes[1].label}, which has`)
  })

  it("shortens only consecutive links of the same transitive property", () => {
    const data = { ...graph, nodes: ["a", "b", "c", "d"].map(id => node(id)) }
    const path = [edge("a", "b", "contains", "some"), edge("b", "c", "contains", "some"),
      edge("c", "d", "contains", "some")]
    const label = (edges: DiagramEdge[]) => presentDiagram({ ...data, edges }, new Set(["b", "c"]),
      new Set(), { compact: false, cardinalities: false }, new Set()).edges[0]
    const transitive = path.map(e => ({ ...e, transitive: true }))
    expect(label(transitive)).toMatchObject({ label: "contains", tooltip: "contains → b → contains → c → contains" })
    expect(label(transitive).labelLines).toBeUndefined()
    expect(label(path).label).toBe("contains b, which contains c, which contains")
    expect(label([transitive[0], transitive[1], edge("c", "d", "owns", "some")]).label).toBe("contains c, which owns")
    expect(label([transitive[0], { ...transitive[1], property: "urn:other" }, transitive[2]]).label)
      .toBe("contains b, which contains c, which contains")
  })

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

  it("draws a relationship stated from both sides as one line, preferring the direct statement", () => {
    const has = { property: "urn:has", label: "has" }, isOf = { property: "urn:of", label: "is of" }
    const inherited = { ...edge("whole", "part", "has", "some"), inverse: isOf, inheritedFrom: "urn:enum" }
    const direct = { ...edge("part", "whole", "of", "exact"), label: "is of", cardinality: 1, inverse: has }
    const lines = (edges: DiagramEdge[], cardinalities = true) => presentDiagram({ ...graph, edges },
      new Set(), new Set(), { cardinalities, compact: false }, new Set()).edges
    for (const edges of [[inherited, direct], [direct, inherited]]) {
      expect(lines(edges)).toHaveLength(1)
      expect(lines(edges)[0]).toMatchObject({
        id: direct.id, source: "part", target: "whole", label: "is of", inverse: has,
        cardinalityLabel: "[1]", sourceCardinalityLabel: "[1..*]",
        tooltip: "Declared in the ontology:\npart → is of → whole\nwhole → has → part (inherited from enum)",
      })
      expect(lines(edges, false)[0].sourceCardinalityLabel).toBeUndefined()
    }
    expect(lines([direct])[0]).toMatchObject({ inverse: has, tooltip: "Declared in the ontology:\npart → is of → whole" })
    expect(lines([inherited, edge("part", "whole", "uses", "some")]).map(e => e.label)).toEqual(["has", "uses"])
    expect(lines([inherited, { ...edge("part", "enum", "of", "some"), inverse: has }])).toHaveLength(2)
  })

  it("makes a card taller for many relationships on one side, but not for its hierarchy", () => {
    const others = Array.from({ length: 6 }, (_, i) => node(String(i)))
    const growth = (edges: DiagramEdge[]) => {
      const [hub] = presentDiagram({ ...graph, nodes: [node("hub"), ...others], edges }, new Set(), new Set(),
        { cardinalities: false, compact: false }, new Set()).nodes
      return hub.height - hub.contentHeight
    }
    const uses = others.map(n => edge("hub", n.id, "uses", "some"))
    expect(growth(uses)).toBeGreaterThan(40)
    expect(growth(uses.slice(0, 1))).toBe(0)
    expect(growth(others.map(n => edge(n.id, "hub", "subclass of", "subClassOf")))).toBe(0)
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

  it("carries concept and attribute definitions and human-readable provenance labels into compact rows", () => {
    const data: DiagramResponse = {
      ...graph,
      nodes: [
        node("whole", {
          isCenter: true,
          definition: "A composite concept.",
          attributes: [
            { property: "urn:code", label: "code", kind: "exact", cardinality: 1, definition: "Short identifier.", inheritedFrom: "urn:enum" },
          ],
        }),
        node("part", { definition: "A component of the whole." }),
        node("enum", { label: "Parent Entity", enumeration: true }),
        node("value", { kind: "individual", definition: "One enumerated option." }),
      ],
    }
    const view = present(data)
    const whole = view.nodes.find(n => n.id === "whole")!
    expect(whole.definition).toBe("A composite concept.")
    expect(whole.rows).toEqual([
      expect.objectContaining({ text: "Part · part [1..*]", definition: "A component of the whole." }),
      expect.objectContaining({ text: "code [1]", definition: "Short identifier.", provenance: "urn:enum", provenanceLabel: "Parent Entity" }),
    ])
    const enumNode = view.nodes.find(n => n.id === "enum")!
    expect(enumNode.rows[0]).toMatchObject({ text: "value", definition: "One enumerated option." })
  })
})
