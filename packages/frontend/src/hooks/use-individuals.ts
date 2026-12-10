import { scopeParams, type OntologyScope } from "@/lib/ontology-scope"
import { useInfiniteQuery } from "@tanstack/react-query"
import { IndividualsPage } from "@acme/shared"

import { apiGetJson } from "@/lib/api"
import { usePreferredLanguage } from "@/hooks/use-preferred-language"

export function individualsQueryKey(
  classIri: string,
  limit: number,
  offset: number,
  scope: OntologyScope,
  lang?: string
) {
  return ["types", "individuals", classIri, limit, offset, scope, lang] as const
}

export async function fetchIndividuals(
  classIri: string,
  limit: number,
  offset: number,
  scope: OntologyScope,
  lang?: string
): Promise<IndividualsPage> {
  const params = scopeParams(scope)
  params.set("class", classIri)
  params.set("limit", String(limit))
  params.set("offset", String(offset))
  if (lang) params.set("lang", lang)
  return apiGetJson<IndividualsPage>(`/types/individuals?${params.toString()}`, {
    telemetryKey: "types.individuals"
  })
}

export function nextIndividualsOffset(page: IndividualsPage): number | undefined {
  const next = page.offset + page.items.length
  return page.items.length > 0 && next < page.total ? next : undefined
}

/** Individuals of a class, loaded a page at a time. */
export function useIndividuals(classIri: string | null, pageSize: number, scope: OntologyScope, enabled = true) {
  const lang = usePreferredLanguage()
  return useInfiniteQuery({
    queryKey: ["types", "individuals", "infinite", classIri, pageSize, scope, lang],
    queryFn: ({ pageParam }) => fetchIndividuals(classIri!, pageSize, pageParam, scope, lang),
    initialPageParam: 0,
    getNextPageParam: nextIndividualsOffset,
    enabled: !!classIri && enabled,
    staleTime: 5 * 60 * 1000
  })
}
