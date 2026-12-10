"use client"

import type { OntologyScope } from "@/lib/ontology-scope"
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { FolderOpen } from "lucide-react"
import type { SavedDiagram } from "@acme/shared"

import { Button } from "@/components/ui/button"
import { listDiagrams, saveDiagram } from "@/lib/saved-diagrams"

export function DiagramLibrary({ name, scope, snapshot, onOpen }: {
  name?: string; scope: OntologyScope; snapshot?: () => SavedDiagram | null; onOpen(name: string): void
}) {
  const panel = React.useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = React.useState(false)
  const [input, setInput] = React.useState(name ?? "")
  const [pending, setPending] = React.useState(false)
  const [confirmation, setConfirmation] = React.useState("")
  const [message, setMessage] = React.useState("")
  const client = useQueryClient()
  const key = ["saved-diagrams", scope]
  const names = useQuery({ queryKey: key, queryFn: () => listDiagrams(scope), enabled: open })
  const filename = input.trim()
  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!filename || !snapshot || pending || !names.data) return
    if (names.data.includes(filename) && confirmation !== filename) {
      setConfirmation(filename)
      setMessage(`A diagram named “${filename}” already exists.`)
      return
    }
    const state = snapshot()
    if (!state) { setMessage("Wait for the diagram to finish arranging, then save again."); return }
    setPending(true)
    try {
      await saveDiagram(filename, state, scope)
      // Keep the open editor intact. Reopening its name fetches the new snapshot.
      await client.invalidateQueries({ queryKey: ["saved-diagram", scope, filename], refetchType: "none" })
      client.setQueryData<string[]>(key, existing => [...new Set([...(existing ?? []), filename])].sort())
      setMessage(`Saved “${filename}”.`)
      setConfirmation("")
    } catch { setMessage("Could not save this diagram. Please retry.") }
    finally { setPending(false) }
  }
  return <details name="diagram-toolbar" ref={panel} className="relative" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="diagram-menu-trigger"><FolderOpen /> Diagrams</summary>
    {open && <div className="diagram-menu">
      {snapshot && <form className="space-y-2 border-b pb-3" onSubmit={save}>
        <label className="block text-xs font-medium">Diagram name
          <input className="mt-1 w-full rounded border bg-background px-2 py-1.5 text-sm" maxLength={128}
            value={input} onChange={e => { setInput(e.target.value); setConfirmation(""); setMessage("") }} />
        </label>
        <Button type="submit" size="sm" disabled={!filename || pending || !names.isSuccess} className="h-7 text-xs">
          {pending ? "Saving…" : confirmation === filename && filename ? "Replace saved diagram" : "Save diagram"}
        </Button>
        {message && <div role="status" className="text-xs">{message}</div>}
      </form>}
      <div className="text-xs font-medium">Open a saved diagram</div>
      {names.isPending ? <p className="text-xs">Loading…</p> : names.isError ? <button className="text-xs underline"
        onClick={() => names.refetch()}>Could not list diagrams. Retry</button> : names.data?.length ?
        <ul className="max-h-48 overflow-auto">{names.data.map(n => <li key={n}>
          <button className="w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-muted" title={n} onClick={() => {
            if (panel.current) panel.current.open = false
            onOpen(n)
          }}>{n}</button>
        </li>)}</ul> : <p className="text-xs text-muted-foreground">No saved diagrams in this ontology.</p>}
    </div>}
  </details>
}
