import { describe, expect, it } from "vitest"
import { defaultOntologyHref, openOntologyHref, scopeParams } from "../lib/ontology-scope"

const catalog = { defaultId: "enterprise", legacyOntologyId: "fibo", ontologies: [
  { id: "enterprise", label: "Enterprise" }, { id: "fibo", label: "FIBO" }
] }

describe("ontology navigation", () => {
  it("keeps legacy bookmarks on their original ontology when the default changes", () => {
    const old = new URLSearchParams("drawing=Order+%26+party&workspace=urn:test&namespace=a&namespace=b")
    const next = new URLSearchParams(defaultOntologyHref(old, catalog).slice(1))
    expect(next.get("drawing")).toBe("Order & party")
    expect(next.getAll("namespace")).toEqual(["a", "b"])
    expect(next.get("workspace")).toBe("urn:test")
    expect(next.get("ontology")).toBe("fibo")
    expect(old.has("ontology")).toBe(false)
    expect(defaultOntologyHref(new URLSearchParams(), catalog)).toBe("?ontology=enterprise")
  })
  it("opens another ontology on its own overview and includes both scope dimensions in API requests", () => {
    expect(openOntologyHref("enterprise")).toBe("?ontology=enterprise")
    expect(Object.fromEntries(scopeParams({ ontology: "enterprise", workspace: "urn:published" }, { lang: "sv" })))
      .toEqual({ ontology: "enterprise", workspace: "urn:published", lang: "sv" })
  })
})
