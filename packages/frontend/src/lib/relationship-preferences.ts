export type LayoutDirection = 'right' | 'left' | 'down' | 'up'
export type LayoutPreferences = Record<string, LayoutDirection>

export function partDirection(property: string): 'whole-to-part' | 'part-to-whole' | undefined {
  const name = property.split(/[/#:]/).pop()?.toLowerCase().replace(/[-_ ]/g, '')
  switch (name) {
    case 'haspart': case 'hascomponent': case 'hasconstituent':
      return 'whole-to-part'
    case 'partof': case 'ispartof': case 'componentof': case 'iscomponentof':
    case 'constituentof': case 'isconstituentof':
      return 'part-to-whole'
  }
}

export function relationshipDirection(
  edge: { property?: string; kind?: string; label?: string }, preferences: LayoutPreferences
): LayoutDirection {
  if (edge.property && Object.prototype.hasOwnProperty.call(preferences, edge.property)) return preferences[edge.property]
  if (edge.kind === 'subClassOf' || edge.kind === 'instanceOf' ||
    edge.property === 'http://www.w3.org/2000/01/rdf-schema#subClassOf') return 'up'
  const part = partDirection(edge.property ?? '') ?? partDirection(edge.label ?? '')
  if (part === 'whole-to-part') return 'down'
  if (part === 'part-to-whole') return 'up'
  return 'right'
}

export function parsePreferences(serialized: string): LayoutPreferences {
  try {
    const parsed: unknown = JSON.parse(serialized)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) =>
      value === 'right' || value === 'left' || value === 'down' || value === 'up'
    ))
  } catch {
    return {}
  }
}
