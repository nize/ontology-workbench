import type { EntityDetails } from "../types/entity"
import { plainAttributeName } from "./terms"

type Ancestor = NonNullable<EntityDetails["ancestors"]>[number]
type Part = { text: string; iri?: string }

const normalize = (text: string) => text.trim().replace(/\s+/gu, " ").toLowerCase()

export function definitionLinks(text: string, ancestors: Ancestor[], inheritedFrom?: string): Part[] {
  if (inheritedFrom) return [{ text }]
  const names = new Map<string, string>()
  for (const ancestor of [...ancestors].sort((a, b) => a.distance - b.distance || a.iri.localeCompare(b.iri))) {
    const fallback = plainAttributeName(ancestor.iri.split(/[#/]/).pop() || "")
    for (const label of [ancestor.label || fallback, ...(ancestor.otherLabels ?? [])]) {
      const key = normalize(label)
      if (key && !names.has(key)) names.set(key, ancestor.iri)
    }
  }
  if (!names.size) return [{ text }]
  const alternatives = [...names.keys()].sort((a, b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"))
  const word = "[\\p{L}\\p{M}\\p{N}_]"
  const pattern = new RegExp(`(?<!${word})(?:${alternatives.join("|")})(?!${word})`, "giu")
  const parts: Part[] = []
  let offset = 0
  for (const match of text.matchAll(pattern)) {
    const start = match.index!
    if (start > offset) parts.push({ text: text.slice(offset, start) })
    parts.push({ text: match[0], iri: names.get(normalize(match[0])) })
    offset = start + match[0].length
  }
  if (offset < text.length) parts.push({ text: text.slice(offset) })
  return parts
}
