import { scopeParams, type OntologyScope } from "@/lib/ontology-scope"
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { TypeTreeNode } from "@acme/shared";
import { apiGetJson } from "@/lib/api";
import { usePreferredLanguage } from "@/hooks/use-preferred-language";

export function typeTreeQueryKey(root: string | undefined, depth: number, scope: OntologyScope, lang?: string) {
  return ["types", "tree", root, depth, scope, lang] as const
}

export async function fetchTypeTree(
  root: string | undefined,
  depth: number = 1,
  scope: OntologyScope,
  lang?: string
): Promise<TypeTreeNode[]> {
  const params = scopeParams(scope);
  if (root) params.set("root", root);
  params.set("depth", depth.toString());
  if (lang) params.set("lang", lang)
  return apiGetJson<TypeTreeNode[]>(`/types/tree?${params.toString()}`, {
    telemetryKey: "types.tree"
  })
}

export function useTypeTree(root: string | undefined, depth: number = 1, scope: OntologyScope) {
  const lang = usePreferredLanguage();
  return useQuery({
    queryKey: typeTreeQueryKey(root, depth, scope, lang),
    queryFn: () => fetchTypeTree(root, depth, scope, lang),
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
}

export function filteredTypeTreeQueryKey(filter: string, scope: OntologyScope, lang?: string) {
  return ["types", "tree", "filter", filter, scope, lang] as const
}

export async function fetchFilteredTypeTree(
  filter: string,
  scope: OntologyScope,
  lang?: string
): Promise<TypeTreeNode[]> {
  const params = scopeParams(scope, { filter })
  if (lang) params.set("lang", lang)
  return apiGetJson<TypeTreeNode[]>(`/types/tree?${params.toString()}`, {
    telemetryKey: "types.tree.filter"
  })
}

/** Matching classes plus their ancestors, searched across the whole hierarchy. Disabled for an empty filter. */
export function useFilteredTypeTree(filter: string, scope: OntologyScope) {
  const lang = usePreferredLanguage()
  return useQuery({
    queryKey: filteredTypeTreeQueryKey(filter, scope, lang),
    queryFn: () => fetchFilteredTypeTree(filter, scope, lang),
    enabled: filter.length > 0,
    staleTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
  })
}
