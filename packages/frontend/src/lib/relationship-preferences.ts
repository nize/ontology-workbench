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

interface Relationship {
  property?: string
  kind?: string
  label?: string
  inverse?: { property: string; label: string }
}
const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' } as const

/** A direction chosen by the user for this relationship or, the other way around, for its inverse. */
function chosenDirection({ property, inverse }: Relationship, preferences: LayoutPreferences): LayoutDirection | undefined {
  const has = (name: string | undefined): name is string => name !== undefined && Object.prototype.hasOwnProperty.call(preferences, name)
  if (has(property)) return preferences[property]
  if (has(inverse?.property)) return opposite[preferences[inverse!.property]]
}

export function relationshipDirection(edge: Relationship, preferences: LayoutPreferences): LayoutDirection {
  const chosen = chosenDirection(edge, preferences)
  if (chosen) return chosen
  if (edge.kind === 'subClassOf' || edge.kind === 'instanceOf' ||
    edge.property === 'http://www.w3.org/2000/01/rdf-schema#subClassOf') return 'up'
  const part = partDirection(edge.property ?? '') ?? partDirection(edge.label ?? '')
  if (part === 'whole-to-part') return 'down'
  if (part === 'part-to-whole') return 'up'
  return 'right'
}

/**
 * The directions in which a link is welcome from its source to its target, and what that is worth to the layout.
 * Compare with the prices in diagram-arrangement: a preference only decides between about equally readable diagrams.
 */
export function directionBonus(edge: Relationship, preferences: LayoutPreferences): { directions: readonly LayoutDirection[]; value: number } {
  const direction = relationshipDirection(edge, preferences)
  if (chosenDirection(edge, preferences)) return { directions: [direction], value: 2.8 }
  if (direction !== 'right') return { directions: [direction], value: 2 }
  // Other links should read left to right or top to bottom. With an inverse, the label can be turned around instead.
  return edge.inverse ? { directions: [], value: 0 } : { directions: ['right', 'down'], value: 1.5 }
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
