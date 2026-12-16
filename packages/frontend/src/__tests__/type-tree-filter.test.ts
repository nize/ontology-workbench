import { describe, expect, it } from "vitest"
import type { TypeTreeNode } from "@acme/shared"

import { branchKey, flattenFilteredTree, pathAtRow, revealBranches } from "../lib/type-tree-filter"

const node = (label: string, children: TypeTreeNode[] = [], matched = false): TypeTreeNode => ({
  iri: `urn:x:${label}`,
  label,
  hasChildren: children.length > 0,
  childCount: children.length,
  matched,
  children,
})

describe("flattenFilteredTree", () => {
  it("lists every branch open, depth-first", () => {
    const tree = [
      node("Thing", [node("Equipment", [node("Pump", [], true)]), node("Place", [node("PumpStation", [], true)])]),
    ]
    expect(flattenFilteredTree(tree).map(({ node, depth }) => `${depth}:${node.label}`)).toEqual([
      "0:Thing",
      "1:Equipment",
      "2:Pump",
      "1:Place",
      "2:PumpStation",
    ])
  })

  it("is empty for an empty tree", () => {
    expect(flattenFilteredTree([])).toEqual([])
  })
})

it("keeps the clicked occurrence when a type has multiple parents", () => {
  const rows = flattenFilteredTree([node("A", [node("Agent")]), node("B", [node("Agent")])])
    .map(({ node, depth }) => ({ iri: node.iri, depth }))
  expect(pathAtRow(rows, 3)).toEqual(["urn:x:B", "urn:x:Agent"])
})

it("opens only the requested occurrence even when the immediate parent is shared", () => {
  const branch = ["A", "Shared", "Child"]
  const expanded = new Set(revealBranches([...branch, "Leaf"]))
  expect(expanded.has(branchKey(branch))).toBe(true)
  expect(expanded.has(branchKey(["B", "Shared", "Child"]))).toBe(false)
  expect(expanded.has(branchKey([...branch, "Leaf"]))).toBe(false)
})

it("collapses a filtered occurrence without hiding the other branch", () => {
  const shared = node("Shared", [node("Leaf", [], true)])
  const collapsed = new Set([branchKey(["urn:x:A", shared.iri])])
  const rows = flattenFilteredTree([node("A", [shared]), node("B", [shared])], collapsed)
  expect(rows.map(row => row.node.label)).toEqual(["A", "Shared", "B", "Shared", "Leaf"])
  expect(rows[1].key).not.toBe(rows[3].key)
})

it("identifies the current parent separately for each occurrence in filtered results", () => {
  const shared = node("Shared")
  const rows = flattenFilteredTree([node("A", [shared]), node("B", [shared])])
  expect(rows.filter(row => row.node === shared).map(row => row.parentIri)).toEqual(["urn:x:A", "urn:x:B"])
})
