import { describe, expect, it } from "vitest"
import { splitInheritedValues } from "../lib/inherited-values"

describe("details panel inherited values", () => {
  const own = { value: "own definition", inheritedFrom: undefined }
  const agent = { value: "agent definition", inheritedFrom: "Agent" }
  const corporation = { value: "corporation definition", inheritedFrom: "Corporation" }
  const ancestors = new Map([
    ["Agent", { iri: "Agent", distance: 4 }],
    ["Corporation", { iri: "Corporation", distance: 1 }]
  ])
  it("keeps the direct definition visible and sorts inherited definitions by distance", () => {
    expect(splitInheritedValues([agent, own, corporation], ancestors, ["Corporation"])).toEqual({
      visible: [own], inherited: [corporation, agent]
    })
  })
  it("keeps every inherited value collapsed even when there is no local value", () => {
    expect(splitInheritedValues([agent, corporation], ancestors, ["Corporation"])).toEqual({
      visible: [], inherited: [corporation, agent]
    })
    expect(splitInheritedValues([corporation], ancestors, ["Corporation"]).visible).toEqual([])
  })
  it("still puts direct parents first if ancestor distances are unavailable", () => {
    expect(splitInheritedValues([agent, corporation], new Map(), ["Corporation"]).inherited).toEqual([corporation, agent])
  })
})
