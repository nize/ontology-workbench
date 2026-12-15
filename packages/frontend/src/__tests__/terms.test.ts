import { describe, expect, it } from "vitest"

import { DEFAULT_VOCABULARY, entityTypeLabel, owlRestrictionPredicate, plainAttributeName, restrictionQualifier, term } from "../lib/terms"

describe("terms", () => {
  it("defaults to plain wording", () => {
    expect(DEFAULT_VOCABULARY).toBe("plain")
  })

  it("reads unlabeled parent names as words while preserving acronyms", () => {
    expect(plainAttributeName("LegalPerson")).toBe("legal person")
    expect(plainAttributeName("USLegalEntity")).toBe("US legal entity")
  })

  it("words section titles per vocabulary", () => {
    expect(term("domain", "plain")).toBe("Applies to")
    expect(term("domain", "owl")).toBe("Domain")
    expect(term("individuals", "plain")).toBe("Items")
  })

  it("keeps inheritance terminology in OWL mode and uses everyday labels in plain mode", () => {
    const keys = ["showInherited", "showInheritedRelationships", "inheritedFrom"] as const
    expect(keys.map(key => term(key, "plain"))).toEqual(["Broader context", "Show more relationships", "From"])
    expect(keys.map(key => term(key, "owl"))).toEqual(["Show inherited", "Show inherited relationships", "Inherited from"])
  })

  it("labels entity types, preferring the property kind", () => {
    expect(entityTypeLabel("class", "plain")).toBe("Type")
    expect(entityTypeLabel("class", "owl")).toBe("Class")
    expect(entityTypeLabel("property", "plain", "object")).toBe("Relationship")
    expect(entityTypeLabel("property", "owl", "datatype")).toBe("Datatype property")
    expect(entityTypeLabel("property", "owl")).toBe("Property")
  })

  it("phrases restrictions in plain words", () => {
    expect(restrictionQualifier({ kind: "some", property: "p", target: { type: "iri", value: "x" } })).toBe("at least one")
    expect(restrictionQualifier({ kind: "min", property: "p", cardinality: 2 })).toBe("at least 2")
    expect(restrictionQualifier({ kind: "exact", property: "p", cardinality: 1 })).toBe("exactly 1")
  })

  it("uses explicit OWL predicates for value and cardinality restrictions", () => {
    const target = { type: "iri" as const, value: "urn:Address" }
    for (const [kind, predicate] of [["some", "someValuesFrom"], ["all", "allValuesFrom"]] as const) {
      expect(owlRestrictionPredicate({ kind, property: "p", target })).toBe("owl:" + predicate)
    }
    expect(owlRestrictionPredicate({ kind: "hasValue", property: "p", value: target })).toBe("owl:hasValue")
    for (const [kind, basic, qualified] of [
      ["min", "minCardinality", "minQualifiedCardinality"],
      ["max", "maxCardinality", "maxQualifiedCardinality"],
      ["exact", "cardinality", "qualifiedCardinality"]
    ] as const) {
      const rule = { kind, property: "p", cardinality: 0 }
      expect(owlRestrictionPredicate(rule)).toBe("owl:" + basic)
      expect(owlRestrictionPredicate({ ...rule, target })).toBe("owl:" + qualified)
      expect(owlRestrictionPredicate({ ...rule, qualified: true })).toBe("owl:" + qualified)
    }
  })
})
