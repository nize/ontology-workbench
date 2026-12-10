import { scopeParams, type OntologyScope } from "@/lib/ontology-scope"
import { useQuery } from "@tanstack/react-query";
import { EntityDetails } from "@/types/entity";
import { apiGetJson } from "@/lib/api";
import { usePreferredLanguage } from "@/hooks/use-preferred-language";

export const ENTITY_QUERY_STALE_TIME_MS = 5 * 60 * 1000;

export function entityQueryKey(iri: string, scope: OntologyScope, lang?: string) {
  return ["entity", iri, scope, lang] as const
}

export async function fetchEntity(iri: string, scope: OntologyScope, lang?: string): Promise<EntityDetails> {
  const encodedIri = encodeURIComponent(iri);
  const params = scopeParams(scope)
  if (lang) params.set("lang", lang)
  return apiGetJson<EntityDetails>(`/entities/${encodedIri}?${params}`, {
    telemetryKey: "entity.details"
  })
}

export function useEntity(iri: string | null, scope: OntologyScope) {
  const lang = usePreferredLanguage();
  return useQuery({
    queryKey: iri ? entityQueryKey(iri, scope, lang) : ["entity", "empty"],
    queryFn: () => fetchEntity(iri!, scope, lang),
    staleTime: ENTITY_QUERY_STALE_TIME_MS,
    enabled: !!iri,
  });
}
