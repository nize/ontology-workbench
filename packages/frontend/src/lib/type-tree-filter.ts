import type { TypeTreeNode } from "@acme/shared"

// A class may occur under several branches, even with the same immediate parent.
export function branchKey(path: readonly string[]): string {
  return JSON.stringify(path)
}

export function revealBranches(path: string[]): string[] {
  return path.slice(1).map((_, index) => branchKey(path.slice(0, index + 1)))
}

export function flattenFilteredTree(
  nodes: TypeTreeNode[], collapsed = new Set<string>(), parent: string[] = []
): Array<{ node: TypeTreeNode; depth: number; key: string; parentIri?: string }> {
  return nodes.flatMap(node => {
    const path = [...parent, node.iri]
    const key = branchKey(path)
    return [
      { node, depth: parent.length, key, parentIri: parent[parent.length - 1] },
      ...(collapsed.has(key) ? [] : flattenFilteredTree(node.children, collapsed, path)),
    ]
  })
}

/** Recover the exact occurrence selected in a depth-first, possibly multi-parent tree. */
export function pathAtRow(rows: readonly { depth: number; iri?: string }[], index: number): string[] {
  const path: string[] = []
  let depth = rows[index]?.depth
  for (let i = index; i >= 0 && depth >= 0; i--) {
    const row = rows[i]
    if (row.depth === depth && row.iri) {
      path.push(row.iri)
      depth--
    }
  }
  return path.reverse()
}
