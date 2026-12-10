import { scopeParams, type OntologyScope } from "@/lib/ontology-scope"
import { useQuery } from "@tanstack/react-query"
import { DiagramResponse } from "@acme/shared"

import { apiGetJson } from "@/lib/api"
import { usePreferredLanguage } from "@/hooks/use-preferred-language"

export const DIAGRAM_QUERY_STALE_TIME_MS = 5 * 60 * 1000

export function diagramQueryKey(center: string, radius: number, scope: OntologyScope, lang?: string) {
  return ["diagram", center, radius, scope, lang] as const
}

export async function fetchDiagram(
  center: string,
  radius: number,
  scope: OntologyScope,
  lang?: string
): Promise<DiagramResponse> {
  const params = scopeParams(scope)
  params.set("center", center)
  params.set("radius", String(radius))
  if (lang) params.set("lang", lang)
  return apiGetJson<DiagramResponse>(`/diagram?${params.toString()}`, {
    telemetryKey: "diagram.view"
  })
}

export function useDiagram(center: string, radius: number, scope: OntologyScope) {
  const lang = usePreferredLanguage()
  return useQuery({
    queryKey: diagramQueryKey(center, radius, scope, lang),
    queryFn: () => fetchDiagram(center, radius, scope, lang),
    staleTime: DIAGRAM_QUERY_STALE_TIME_MS,
    enabled: !!center
  })
}
