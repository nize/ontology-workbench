"use client"

import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { EyeOff, Plus, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { usePreferredLanguage } from "@/hooks/use-preferred-language"
import { useWorkbenchSettings, WORKBENCH_SETTINGS_QUERY_KEY } from "@/hooks/use-workbench-settings"
import type { OntologyScope } from "@/lib/ontology-scope"
import {
  fetchAnnotationProperties,
  isValidAnnotationIri,
  saveWorkbenchSettings,
} from "@/lib/workbench-settings"

export const OpenSettings = React.createContext<(() => void) | null>(null)

function iriFragment(iri: string): string {
  const name = iri.split(/[#/]/).pop()
  return name || iri
}

export function WorkbenchSettingsDialog({
  open,
  onClose,
  scope,
}: {
  open: boolean
  onClose(): void
  scope: OntologyScope
}) {
  const dialogRef = React.useRef<HTMLDialogElement>(null)
  const client = useQueryClient()
  const lang = usePreferredLanguage()
  const settingsQuery = useWorkbenchSettings()
  const propertiesQuery = useQuery({
    queryKey: ["annotation-properties", scope, lang],
    queryFn: () => fetchAnnotationProperties(scope, lang),
    enabled: open,
    staleTime: 60_000,
  })

  const [draft, setDraft] = React.useState<string[]>([])
  const [touched, setTouched] = React.useState(false)
  const [iriInput, setIriInput] = React.useState("")
  const [inputError, setInputError] = React.useState("")
  const [filter, setFilter] = React.useState("")
  const [saving, setSaving] = React.useState(false)
  const [status, setStatus] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null)

  React.useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) dialog.showModal()
      setDraft(settingsQuery.settings.excludedAnnotations)
      setTouched(false)
      setIriInput("")
      setInputError("")
      setFilter("")
      setStatus(null)
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  // Sync draft if settings finish loading right after the dialog opens.
  React.useEffect(() => {
    if (open && !touched && settingsQuery.data) {
      setDraft(settingsQuery.data.excludedAnnotations)
    }
  }, [open, touched, settingsQuery.data])

  const saved = settingsQuery.settings.excludedAnnotations
  const dirty = draft.length !== saved.length || draft.some((iri, i) => saved[i] !== iri)
  const draftSet = React.useMemo(() => new Set(draft), [draft])
  const labelByIri = React.useMemo(
    () => new Map((propertiesQuery.data ?? []).map((p) => [p.iri, p.label])),
    [propertiesQuery.data]
  )

  const toggleIri = (iri: string) => {
    setTouched(true)
    setStatus(null)
    setDraft((prev) => (prev.includes(iri) ? prev.filter((item) => item !== iri) : [...prev, iri]))
  }

  const addCustomIri = (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = iriInput.trim()
    if (!trimmed) return
    if (!isValidAnnotationIri(trimmed)) {
      setInputError("Enter a full IRI, e.g. http://www.w3.org/2000/01/rdf-schema#isDefinedBy")
      return
    }
    if (draftSet.has(trimmed)) {
      setInputError("This annotation IRI is already in the exclude list.")
      return
    }
    setTouched(true)
    setDraft((prev) => [...prev, trimmed])
    setIriInput("")
    setInputError("")
    setStatus(null)
  }

  const handleSave = async () => {
    setSaving(true)
    setStatus(null)
    try {
      const persisted = await saveWorkbenchSettings({ excludedAnnotations: draft })
      client.setQueryData(WORKBENCH_SETTINGS_QUERY_KEY, persisted)
      setDraft(persisted.excludedAnnotations)
      setTouched(false)
      setStatus({ kind: "ok", text: "Saved to the shared workbench repository." })
    } catch {
      setStatus({
        kind: "error",
        text: "Could not save settings. Check that the shared workbench repository is configured and writable.",
      })
    } finally {
      setSaving(false)
    }
  }

  const needle = filter.trim().toLocaleLowerCase()
  const filteredProperties = (propertiesQuery.data ?? []).filter((prop) => {
    if (!needle) return true
    return (
      prop.iri.toLocaleLowerCase().includes(needle)
      || (prop.label?.toLocaleLowerCase().includes(needle) ?? false)
    )
  })

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="workbench-settings-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose()
      }}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-hidden rounded-lg border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/40"
    >
      {open && (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
            <div>
              <h2 id="workbench-settings-title" className="flex items-center gap-2 text-base font-semibold">
                <EyeOff className="h-4 w-4 text-muted-foreground" />
                Hidden annotations
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Exclude annotation properties from the entity details side panel for all users. Stored in the common workbench repository.
              </p>
            </div>
            <button
              type="button"
              aria-label="Close settings"
              onClick={onClose}
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {settingsQuery.isError && (
              <div role="alert" className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <span>Could not load saved settings from the workbench repository.</span>
                <button type="button" className="underline" onClick={() => settingsQuery.refetch()}>
                  Retry
                </button>
              </div>
            )}

            <form onSubmit={addCustomIri} className="space-y-1.5">
              <label htmlFor="exclude-annotation-iri" className="block text-xs font-medium">
                Add annotation IRI to hide
              </label>
              <div className="flex gap-2">
                <input
                  id="exclude-annotation-iri"
                  type="text"
                  value={iriInput}
                  onChange={(e) => {
                    setIriInput(e.target.value)
                    if (inputError) setInputError("")
                  }}
                  placeholder="http://www.w3.org/2000/01/rdf-schema#isDefinedBy"
                  className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <Button type="submit" size="sm" variant="secondary" className="h-8 shrink-0 gap-1 px-2.5 text-xs">
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </Button>
              </div>
              {inputError && <p role="alert" className="text-xs text-destructive">{inputError}</p>}
            </form>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-medium">
                  Currently excluded ({draft.length})
                </h3>
                {draft.length > 1 && (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground hover:text-foreground hover:underline"
                    onClick={() => {
                      setTouched(true)
                      setDraft([])
                      setStatus(null)
                    }}
                  >
                    Clear all
                  </button>
                )}
              </div>
              {draft.length === 0 ? (
                <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
                  No annotations are excluded. All annotations appear in the side panel.
                </p>
              ) : (
                <ul className="max-h-40 divide-y overflow-y-auto rounded-md border">
                  {draft.map((iri) => {
                    const label = labelByIri.get(iri)
                    return (
                      <li key={iri} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{label || iriFragment(iri)}</div>
                          <div className="truncate font-mono text-[11px] text-muted-foreground" title={iri}>
                            {iri}
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Stop hiding ${label || iri}`}
                          onClick={() => toggleIri(iri)}
                          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            <div className="space-y-2 border-t pt-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-medium">Annotations in this ontology</h3>
                {propertiesQuery.data && propertiesQuery.data.length > 0 && (
                  <span className="text-[11px] text-muted-foreground">
                    Checked items are hidden
                  </span>
                )}
              </div>
              {(propertiesQuery.data?.length ?? 0) > 6 && (
                <label className="relative block">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    type="search"
                    aria-label="Filter ontology annotations"
                    placeholder="Filter annotations…"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    className="h-7 w-full rounded-md border bg-background pl-8 pr-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </label>
              )}
              {propertiesQuery.isPending ? (
                <p className="text-xs text-muted-foreground">Loading annotation properties…</p>
              ) : propertiesQuery.isError ? (
                <p className="text-xs text-muted-foreground">
                  Could not load annotation properties.{" "}
                  <button type="button" className="underline" onClick={() => propertiesQuery.refetch()}>
                    Retry
                  </button>
                </p>
              ) : filteredProperties.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {propertiesQuery.data?.length ? "No matching annotations." : "No annotation properties detected in this ontology."}
                </p>
              ) : (
                <div className="max-h-52 divide-y overflow-y-auto rounded-md border">
                  {filteredProperties.map((prop) => {
                    const checked = draftSet.has(prop.iri)
                    return (
                      <label
                        key={prop.iri}
                        className="flex cursor-pointer items-start gap-2.5 px-2.5 py-2 text-xs hover:bg-muted/60"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={checked}
                          onChange={() => toggleIri(prop.iri)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{prop.label || iriFragment(prop.iri)}</span>
                          <span className="block truncate font-mono text-[11px] text-muted-foreground" title={prop.iri}>
                            {prop.iri}
                          </span>
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-4 py-3">
            <div className="min-w-0 flex-1 text-xs">
              {status && (
                <span
                  role={status.kind === "error" ? "alert" : "status"}
                  className={status.kind === "error" ? "text-destructive" : "text-muted-foreground"}
                >
                  {status.text}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Close
              </Button>
              <Button type="button" size="sm" disabled={saving || !dirty} onClick={handleSave}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  )
}
