import { describe, expect, it } from "vitest"
import { filterVisibleAnnotations, isValidAnnotationIri } from "../lib/annotation-filters"

describe("workbench settings helpers", () => {
  it("validates annotation IRIs", () => {
    expect(isValidAnnotationIri("http://www.w3.org/2000/01/rdf-schema#isDefinedBy")).toBe(true)
    expect(isValidAnnotationIri("urn:example:note")).toBe(true)
    expect(isValidAnnotationIri("  https://example.org/a/b  ")).toBe(true)
    expect(isValidAnnotationIri("")).toBe(false)
    expect(isValidAnnotationIri("isDefinedBy")).toBe(false)
    expect(isValidAnnotationIri("http://example.org/with space")).toBe(false)
    expect(isValidAnnotationIri("http://example.org/bad\nline")).toBe(false)
  })

  it("filters excluded annotations and counts hidden non-empty groups", () => {
    const annotations = [
      { predicate: "http://www.w3.org/2004/02/skos/core#definition", values: [{ type: "literal" as const, value: "Def" }] },
      { predicate: "http://www.w3.org/2000/01/rdf-schema#isDefinedBy", values: [{ type: "iri" as const, value: "https://example.org/" }] },
      { predicate: "http://www.w3.org/2004/02/skos/core#editorialNote", values: [] },
    ]
    const excluded = new Set([
      "http://www.w3.org/2000/01/rdf-schema#isDefinedBy",
      "http://www.w3.org/2004/02/skos/core#editorialNote",
    ])
    const { visible, hiddenCount } = filterVisibleAnnotations(annotations, excluded)
    expect(visible.map((a) => a.predicate)).toEqual(["http://www.w3.org/2004/02/skos/core#definition"])
    expect(hiddenCount).toBe(1)
  })
})
