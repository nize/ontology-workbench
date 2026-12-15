import { expect, it } from "vitest"
import { definitionLinks } from "../lib/definition-links"

const ancestors = [
  { iri: "urn:person", distance: 2, label: "person" },
  { iri: "urn:legal", distance: 1, label: "legal person", otherLabels: ["juridisk person"] },
  { iri: "urn:party", distance: 3, label: "party" }
]

it("links the longest whole ancestor names while preserving the original text", () => {
  const text = "Legal  person, PERSON, party. A counterparty or personal name."
  const parts = definitionLinks(text, ancestors)
  expect(parts.map(p => p.text).join("")).toBe(text)
  expect(parts.filter(p => p.iri).map(p => p.iri)).toEqual(["urn:legal", "urn:person", "urn:party"])
})

it("matches translated names and prefers the closest ancestor with a matching label", () => {
  const other = { iri: "urn:other", distance: 4, label: "juridisk person" }
  expect(definitionLinks("Juridisk person", [other, ...ancestors])[0].iri).toBe("urn:legal")
})

it("leaves all names in broader context unlinked, including other ancestors", () => {
  const text = "A legal person is a party."
  expect(definitionLinks(text, ancestors, "urn:legal")).toEqual([{ text }])
})

it("treats punctuation literally and respects Unicode word boundaries", () => {
  const names = [{ iri: "urn:x", distance: 1, label: "Å (A+B)" }]
  expect(definitionLinks("på (A+B) Å (A+B)", names)).toEqual([
    { text: "på (A+B) " }, { text: "Å (A+B)", iri: "urn:x" }
  ])
})
