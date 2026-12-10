import type { TypeTreeNode } from "@acme/shared"

/**
 * Depth-first rows for a server-filtered type tree. The tree arrives already
 * pruned to matches and their ancestors, so every branch is shown open.
 */
export function flattenFilteredTree(
  nodes: TypeTreeNode[],
  depth = 0
): Array<{ node: TypeTreeNode; depth: number }> {
  return nodes.flatMap((node) => [
    { node, depth },
    ...flattenFilteredTree(node.children, depth + 1),
  ])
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
