type Ancestor = { iri: string; distance: number; label?: string }

export function splitInheritedValues<T extends { inheritedFrom?: string }>(
  items: T[], ancestors: ReadonlyMap<string, Ancestor>, directParents: readonly string[]
) {
  const distance = (iri: string) =>
    ancestors.get(iri)?.distance ?? (directParents.includes(iri) ? 1 : Infinity)
  const name = (iri: string) => ancestors.get(iri)?.label || iri
  const visible = items.filter(item => !item.inheritedFrom)
  const inherited = items.filter(item => item.inheritedFrom)
    .sort((a, b) => {
      const first = a.inheritedFrom!
      const second = b.inheritedFrom!
      return distance(first) - distance(second) || name(first).localeCompare(name(second)) || first.localeCompare(second)
    })
  return { visible, inherited }
}
