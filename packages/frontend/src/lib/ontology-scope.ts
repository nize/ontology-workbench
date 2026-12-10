import type { OntologyCatalogResponse } from "@acme/shared"

/** Both dimensions belong to every ontology data request and its React Query key. */
export interface OntologyScope {
  ontology: string
  workspace?: string
}

export function scopeParams(scope: OntologyScope, init?: Record<string, string>) {
  const params = new URLSearchParams(init)
  params.set("ontology", scope.ontology)
  if (scope.workspace) params.set("workspace", scope.workspace)
  return params
}

/** Old bookmarks keep their workspace, focus, saved drawing and search filters. */
export function defaultOntologyHref(params: URLSearchParams, catalog: OntologyCatalogResponse) {
  const next = new URLSearchParams(params)
  const legacyLink = ["workspace", "drawing", "center", "entity"].some(key => params.has(key))
  next.set("ontology", (legacyLink && catalog.legacyOntologyId) || catalog.defaultId)
  return `?${next}`
}

/** Opening another ontology starts on its overview with no previous entity or drawing. */
export function openOntologyHref(id: string) {
  return `?${new URLSearchParams({ ontology: id })}`
}
