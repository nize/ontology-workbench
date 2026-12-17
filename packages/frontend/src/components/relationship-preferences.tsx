"use client"

import type { OntologyScope } from "@/lib/ontology-scope"
import { useOntology } from "@/components/ontology-picker"
import * as React from 'react'
import { directionBonus, parsePreferences, type LayoutDirection, type LayoutPreferences } from '@/lib/relationship-preferences'
import type { LayoutEdge } from '@/lib/diagram-layout'

const CHANGE_EVENT = 'workbench:relationship-layout'
const memoryFallback = new Map<string, string>()

export function useRelationshipPreferences(scope: OntologyScope): [LayoutPreferences, (value: LayoutPreferences) => void] {
  const { catalog } = useOntology()
  const key = scope.ontology === catalog.legacyOntologyId
    ? `ontology-workbench:relationship-layout:${scope.workspace ?? 'main'}`
    : `ontology-workbench:ontology-relationship-layout:${JSON.stringify([scope.ontology, scope.workspace])}`
  const subscribe = React.useCallback((notify: () => void) => {
    const onStorage = (event: StorageEvent) => { if (!event.key || event.key === key) notify() }
    window.addEventListener(CHANGE_EVENT, notify)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(CHANGE_EVENT, notify)
      window.removeEventListener('storage', onStorage)
    }
  }, [key])
  const read = React.useCallback(() => {
    const fallback = memoryFallback.get(key)
    if (fallback) return fallback
    try { return window.localStorage.getItem(key) ?? '{}' } catch { return '{}' }
  }, [key])
  const raw = React.useSyncExternalStore(subscribe, read, () => '{}')
  const preferences = React.useMemo(() => parsePreferences(raw), [raw])
  const update = React.useCallback((value: LayoutPreferences) => {
    const serialized = JSON.stringify(value)
    try {
      window.localStorage.setItem(key, serialized)
      memoryFallback.delete(key)
    } catch { memoryFallback.set(key, serialized) }
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }, [key])
  return [preferences, update]
}

const directions: Record<LayoutDirection, string> = {
  right: 'Left to right', left: 'Right to left', down: 'Top to bottom', up: 'Bottom to top'
}

export function RelationshipPreferences({ edges, preferences, onChange }: {
  edges: readonly LayoutEdge[]
  preferences: LayoutPreferences
  onChange: (value: LayoutPreferences) => void
}) {
  const types = new Map<string, Pick<LayoutEdge, 'kind' | 'label' | 'property' | 'inverse'>>()
  for (const edge of edges) if (edge.property) types.set(edge.property, edge)
  for (const property of Object.keys(preferences)) if (!types.has(property)) types.set(property, { property })
  const options = [...types].map(([iri, edge]) => ({ iri, label: edge.label || iri.split(/[/#:]/).pop() || iri }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.iri.localeCompare(b.iri))
  const [selected, setSelected] = React.useState('')
  const iri = types.has(selected) ? selected : options[0]?.iri
  if (!iri) return null
  const { [iri]: chosen, ...others } = preferences
  const automatic = directionBonus(types.get(iri)!, others).directions.join(' or ') || 'any direction'
  const selectStyle = 'min-w-0 w-full rounded border bg-background px-2 py-1 text-xs'
  return <fieldset className="space-y-2 border-t pt-2">
    <legend className="text-xs font-medium">Preferred directions</legend>
    <p className="text-[11px] text-muted-foreground">Followed where the diagram stays easy to read.</p>
    <label className="block space-y-1 text-xs">Relationship type
      <select className={selectStyle} value={iri} title={iri} onChange={(event) => setSelected(event.target.value)}>
        {options.map((option) => <option key={option.iri} value={option.iri} title={option.iri}>{option.label}</option>)}
      </select>
    </label>
    <label className="block space-y-1 text-xs">Source to target
      <select className={selectStyle} value={chosen ?? 'auto'} onChange={(event) => {
        onChange(event.target.value === 'auto' ? others : { ...preferences, [iri]: event.target.value as LayoutDirection })
      }}>
        <option value="auto">Automatic ({automatic})</option>
        {Object.entries(directions).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    </label>
  </fieldset>
}
