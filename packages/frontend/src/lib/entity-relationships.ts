import type { ClassProperty } from "@acme/shared"
import type { EntityDetails, Restriction } from "../types/entity"
import { splitInheritedValues } from "./inherited-values"

export interface RelationshipFacts {
  inheritedFrom?: string
  declarations: ClassProperty[]
  restrictions: Restriction[]
}

export function entityRelationships(entity: Pick<EntityDetails,
  "properties" | "restrictions" | "inheritedRestrictions" | "ancestors" | "superclasses">) {
  const ancestors = new Map(entity.ancestors?.map(a => [a.iri, a]))
  const byProperty = new Map<string, Map<string | undefined, RelationshipFacts>>()
  function facts(property: string, origin?: string) {
    const groups = byProperty.get(property) ?? new Map<string | undefined, RelationshipFacts>()
    byProperty.set(property, groups)
    const group = groups.get(origin) ?? { inheritedFrom: origin, declarations: [], restrictions: [] }
    groups.set(origin, group)
    return group
  }
  for (const p of entity.properties ?? []) facts(p.property, p.inheritedFrom).declarations.push(p)
  for (const r of entity.restrictions ?? []) facts(r.property).restrictions.push(r)
  for (const r of entity.inheritedRestrictions ?? []) facts(r.property, r.inheritedFrom).restrictions.push(r)

  const shortName = (iri: string) => iri.split(/[#/]/).pop() || iri
  const rows = [...byProperty].sort(([a], [b]) =>
    shortName(a).localeCompare(shortName(b)) || a.localeCompare(b)
  ).map(([property, groups]) => {
    const { visible, inherited } = splitInheritedValues([...groups.values()], ancestors, entity.superclasses)
    return { property, direct: visible[0], inherited, inheritedFrom: visible.length ? undefined : inherited[0].inheritedFrom }
  })
  return splitInheritedValues(rows, ancestors, entity.superclasses)
}
