"use client"

import { scopeParams, type OntologyScope } from "@/lib/ontology-scope"
import type { SavedDiagram } from "@acme/shared"
import { apiGetJson, apiPutJson } from "@/lib/api"

function diagramPath(scope: OntologyScope, name?: string) {
  const params = scopeParams(scope)
  if (name !== undefined) params.set("name", name)
  return `/diagrams${name === undefined ? "" : "/by-name"}?${params}`
}

export function listDiagrams(scope: OntologyScope) {
  return apiGetJson<string[]>(diagramPath(scope), { telemetryKey: "diagram.list", silentErrorToast: true })
}

export function loadDiagram(name: string, scope: OntologyScope) {
  return apiGetJson<SavedDiagram>(diagramPath(scope, name), { telemetryKey: "diagram.load", silentErrorToast: true })
}

export function saveDiagram(name: string, state: SavedDiagram, scope: OntologyScope) {
  return apiPutJson<{ name: string }>(diagramPath(scope, name), state, {
    telemetryKey: "diagram.save", silentErrorToast: true
  })
}
