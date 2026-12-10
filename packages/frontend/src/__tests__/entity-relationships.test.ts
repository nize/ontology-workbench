import { expect, it } from "vitest"
import { entityRelationships } from "../lib/entity-relationships"

it("combines ranges and rules without promoting inherited facts or restriction targets to direct ranges", () => {
  const parent = "Party", remote = "Agent"
  const rule = { kind: "min" as const, property: "mail", cardinality: 0 }
  const rels = entityRelationships({
    ancestors: [{ iri: parent, distance: 1 }, { iri: remote, distance: 2 }],
    superclasses: [parent],
    properties: [
      { property: "aaa", inheritedFrom: remote, datatype: false },
      { property: "mail", range: "Address", inheritedFrom: parent, datatype: false },
      { property: "mixed", range: "Address", inheritedFrom: parent, datatype: false },
      { property: "owns", range: "Ownership", datatype: false }
    ],
    restrictions: [{ kind: "some", property: "mixed", target: { type: "iri", value: "StreetAddress" } }],
    inheritedRestrictions: [{ ...rule, inheritedFrom: parent }, { ...rule, inheritedFrom: remote }]
  })
  expect(rels.visible.map(r => r.property)).toEqual(["mixed", "owns"])
  expect(rels.visible[0].direct.declarations).toEqual([])
  expect(rels.visible[0].direct.restrictions).toHaveLength(1)
  expect(rels.visible[0].inherited[0].declarations[0].range).toBe("Address")
  expect(rels.inherited.map(r => r.property)).toEqual(["mail", "aaa"])
  expect(rels.inherited[0].inherited.map(f => f.inheritedFrom)).toEqual([parent, remote])
  expect(rels.inherited[0].inherited[0]).toMatchObject({
    declarations: [{ range: "Address" }], restrictions: [{ kind: "min", cardinality: 0 }]
  })
})
