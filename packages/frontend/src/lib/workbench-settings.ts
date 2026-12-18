import type { AnnotationPropertyOption, WorkbenchSettings } from "@acme/shared"
import { apiGetJson, apiPutJson } from "@/lib/api"
import { scopeParams, type OntologyScope } from "@/lib/ontology-scope"

export { filterVisibleAnnotations, isValidAnnotationIri } from "./annotation-filters"

export function fetchWorkbenchSettings(): Promise<WorkbenchSettings> {
  return apiGetJson<WorkbenchSettings>("/settings", {
    telemetryKey: "settings.load",
    silentErrorToast: true,
    retries: 0,
  })
}

export function saveWorkbenchSettings(settings: WorkbenchSettings): Promise<WorkbenchSettings> {
  return apiPutJson<WorkbenchSettings>("/settings", settings, {
    telemetryKey: "settings.save",
    silentErrorToast: true,
  })
}

export function fetchAnnotationProperties(scope: OntologyScope, lang: string): Promise<AnnotationPropertyOption[]> {
  return apiGetJson<AnnotationPropertyOption[]>(
    `/entities/annotation-properties?${scopeParams(scope, { lang })}`,
    { telemetryKey: "entities.annotationProperties", silentErrorToast: true }
  )
}
