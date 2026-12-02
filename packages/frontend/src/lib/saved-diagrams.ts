"use client"

import type { SavedDiagram } from "@acme/shared"
import { apiGetJson, apiPutJson } from "@/lib/api"

function diagramPath(workspace?: string, name?: string) {
  const params = new URLSearchParams()
  if (workspace) params.set("workspace", workspace)
  if (name !== undefined) params.set("name", name)
  const query = params.toString()
  return `/diagrams${name === undefined ? "" : "/by-name"}${query ? `?${query}` : ""}`
}

export function listDiagrams(workspace?: string) {
  return apiGetJson<string[]>(diagramPath(workspace), { telemetryKey: "diagram.list", silentErrorToast: true })
}

export function loadDiagram(name: string, workspace?: string) {
  return apiGetJson<SavedDiagram>(diagramPath(workspace, name), { telemetryKey: "diagram.load", silentErrorToast: true })
}

export function saveDiagram(name: string, state: SavedDiagram, workspace?: string) {
  return apiPutJson<{ name: string }>(diagramPath(workspace, name), state, {
    telemetryKey: "diagram.save", silentErrorToast: true
  })
}
