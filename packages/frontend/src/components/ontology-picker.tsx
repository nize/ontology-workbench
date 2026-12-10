"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { useRouter, useSearchParams } from "next/navigation"
import type { OntologyCatalogResponse } from "@acme/shared"

import { apiGetJson } from "@/lib/api"
import { defaultOntologyHref, openOntologyHref, type OntologyScope } from "@/lib/ontology-scope"

const Selection = React.createContext<{ scope: OntologyScope; catalog: OntologyCatalogResponse } | null>(null)

export function useOntology() {
  const selection = React.useContext(Selection)
  if (!selection) throw new Error("Missing ontology selection")
  return selection
}

export function OntologyBoundary({ children }: { children: React.ReactNode }) {
  const params = useSearchParams()
  const router = useRouter()
  const { data: catalog, isError, refetch } = useQuery({
    queryKey: ["ontology-catalog"],
    queryFn: () => apiGetJson<OntologyCatalogResponse>("/ontologies", { telemetryKey: "ontologies.list", silentErrorToast: true })
  })
  const ids = params.getAll("ontology")
  const id = ids[0]
  const hasSelection = ids.length > 0
  React.useEffect(() => {
    if (catalog && !hasSelection) router.replace(defaultOntologyHref(params, catalog), { scroll: false })
  }, [catalog, hasSelection, params, router])
  if (isError && !catalog) return <div role="alert" className="p-6 text-sm">
    Could not load the ontology catalog. <button className="underline" onClick={() => refetch()}>Retry</button>
  </div>
  if (!catalog || !hasSelection) return <p role="status" className="p-6 text-sm">Opening ontology…</p>
  if (ids.length !== 1 || !catalog.ontologies.some(item => item.id === id)) return <div role="alert" className="p-6 text-sm">
    This ontology is unavailable. <button className="underline" onClick={() => router.push(openOntologyHref(catalog.defaultId))}>
      Open the default ontology
    </button>
  </div>
  const scope = { ontology: id, workspace: params.get("workspace") ?? undefined }
  return <Selection.Provider key={JSON.stringify(scope)} value={{ catalog, scope }}>{children}</Selection.Provider>
}

export function OntologyPicker() {
  const { catalog, scope } = useOntology()
  const router = useRouter()
  return <label className="flex min-w-0 items-center gap-2 text-sm">
    <span className="text-muted-foreground">Ontology</span>
    <select aria-label="Open ontology" title="Open an ontology overview. Save any diagram edits before switching." className="max-w-40 truncate rounded border bg-background px-2 py-1 font-medium"
      value={scope.ontology} onChange={event => router.push(openOntologyHref(event.target.value), { scroll: false })}>
      {catalog.ontologies.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
  </label>
}
