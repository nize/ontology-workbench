"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import type { WorkbenchSettings } from "@acme/shared"
import { fetchWorkbenchSettings } from "@/lib/workbench-settings"

export const WORKBENCH_SETTINGS_QUERY_KEY = ["workbench-settings"] as const
const EMPTY_SETTINGS: WorkbenchSettings = { excludedAnnotations: [] }

export function useWorkbenchSettings() {
  const query = useQuery({
    queryKey: WORKBENCH_SETTINGS_QUERY_KEY,
    queryFn: fetchWorkbenchSettings,
    staleTime: 60_000,
    retry: false,
  })
  const settings = query.data ?? EMPTY_SETTINGS
  const excludedSet = React.useMemo(
    () => new Set(settings.excludedAnnotations),
    [settings.excludedAnnotations]
  )
  return { ...query, settings, excludedSet }
}
