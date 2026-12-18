"use client"

import { OntologyPicker, useOntology } from "@/components/ontology-picker"
import * as React from "react"
import Link from "next/link"
import { ImperativePanelHandle } from "react-resizable-panels"
import { Search, PanelLeft, PanelRight, Settings } from "lucide-react"
import { useSearchParams, useRouter, usePathname } from "next/navigation"

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/components/theme-toggle"
import { VocabularyToggle } from "@/components/vocabulary-toggle"
import { LanguageSelect } from "@/components/language-select"
import { EntityDetailsPanel } from "@/components/entity-details"
import { RevealType } from "./hierarchy-navigation"
import { OpenSettings, WorkbenchSettingsDialog } from "@/components/workbench-settings"
import { TypeNavigator } from "@/components/type-navigator"
import { GlobalSearch } from "@/components/global-search"
import { DevTelemetry } from "@/components/dev-telemetry"
import { useMediaQuery } from "@/hooks/use-media-query"
import { cn } from "@/lib/utils"
import { readCenter, updateUrlParams } from "@/lib/url-state"

interface ShellProps {
  children: React.ReactNode
  nav?: React.ReactNode
  details?: React.ReactNode
}

export function Shell({ children, nav, details }: ShellProps) {
  const isDesktop = useMediaQuery("(min-width: 1024px)")
  const isLargeDesktop = useMediaQuery("(min-width: 1280px)")
  
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const entityIri = searchParams.get("entity") ?? readCenter(searchParams)
  const { scope } = useOntology()

  const leftPanelRef = React.useRef<ImperativePanelHandle>(null)
  const rightPanelRef = React.useRef<ImperativePanelHandle>(null)
  const searchInputRef = React.useRef<HTMLInputElement>(null)

  const [isLeftCollapsed, setIsLeftCollapsed] = React.useState(false)
  const [isRightCollapsed, setIsRightCollapsed] = React.useState(true)

  const [request, setRequest] = React.useState<{ iri: string } | null>(null)
  const [mobileTree, setMobileTree] = React.useState(false)
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const openSettings = React.useCallback(() => setSettingsOpen(true), [])
  const revealType = (iri: string) => {
    setRequest({ iri })
    if (isDesktop) leftPanelRef.current?.expand()
    else setMobileTree(true)
  }
  const navigator = (visible: boolean) => nav || <TypeNavigator scope={scope} selected={entityIri} visible={visible} request={request} />

  const syncDetailsInUrl = React.useCallback(
    (collapsed: boolean) => {
      const params = updateUrlParams(searchParams, { details: collapsed ? "off" : "on" })
      router.replace(`${pathname}?${params.toString()}`)
    },
    [pathname, router, searchParams]
  )

  // Initialize state from URL and props
  React.useEffect(() => {
    const detailsParam = searchParams.get("details")
    if (detailsParam === "on") {
      setIsRightCollapsed(false)
      rightPanelRef.current?.expand()
    } else if (detailsParam === "off") {
      setIsRightCollapsed(true)
      rightPanelRef.current?.collapse()
    } else {
      // Default behavior based on screen size
      if (isLargeDesktop) {
        setIsRightCollapsed(false)
        rightPanelRef.current?.expand()
      } else {
        setIsRightCollapsed(true)
        rightPanelRef.current?.collapse()
      }
    }
  }, [searchParams, isLargeDesktop])

  const toggleLeft = () => {
    const panel = leftPanelRef.current
    if (panel) {
      if (isLeftCollapsed) panel.expand()
      else panel.collapse()
      setIsLeftCollapsed(!isLeftCollapsed)
    }
  }

  const toggleRight = () => {
    const panel = rightPanelRef.current
    if (panel) {
      const newCollapsed = !isRightCollapsed
      if (newCollapsed) panel.collapse()
      else panel.expand()
      setIsRightCollapsed(newCollapsed)
      syncDetailsInUrl(newCollapsed)
    }
  }

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return
      }

      if (e.key === "[") {
        toggleLeft()
      } else if (e.key === "]") {
        toggleRight()
      } else if (e.key === "/" || (e.metaKey && e.key === "k") || (e.ctrlKey && e.key === "k")) {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [isLeftCollapsed, isRightCollapsed, searchParams, pathname, router])

  const diagramHref = `?${updateUrlParams(searchParams, { pane: "diagram" })}`
  const workbenchLink = <Link href={diagramHref} className="font-bold">Ontology Workbench</Link>

  if (!isDesktop) {
    return (
      <OpenSettings.Provider value={openSettings}><RevealType.Provider value={revealType}><div className="flex flex-col h-screen bg-background text-foreground">
        <header className="flex flex-wrap items-center justify-between gap-2 p-4 border-b">
          {workbenchLink}
          <OntologyPicker />
          <div className="flex items-center gap-2">
             <Button variant="ghost" size="icon" onClick={() => {}}>
               <Search className="h-5 w-5" />
             </Button>
             <LanguageSelect scope={scope} />
             <VocabularyToggle />
             <Button variant="ghost" size="icon" onClick={openSettings} title="Workbench settings" aria-label="Workbench settings">
               <Settings className="h-5 w-5" />
             </Button>
             <ThemeToggle />
          </div>
        </header>
        <main className="flex-1 overflow-auto p-4">
          {children}
        </main>
        <aside hidden={!mobileTree} aria-label="Type hierarchy" className="absolute inset-y-0 left-0 z-40 w-[min(85vw,24rem)] border-r bg-background shadow-lg">
          <div className="flex h-full flex-col">
            <Button className="m-2 self-end" variant="outline" size="sm" onClick={() => setMobileTree(false)}>Close hierarchy</Button>
            <div className="min-h-0 flex-1">{mobileTree || request ? navigator(mobileTree) : null}</div>
          </div>
        </aside>
        {entityIri && searchParams.get("details") === "on" && (
          <aside aria-label="Entity details" className="absolute inset-y-0 right-0 z-30 flex w-[min(85vw,24rem)] flex-col border-l bg-background shadow-lg">
            <Button className="m-2 self-end" variant="outline" size="sm" onClick={() => syncDetailsInUrl(true)}>Close details</Button>
            <div className="min-h-0 flex-1"><EntityDetailsPanel iri={entityIri} scope={scope} /></div>
          </aside>
        )}
        <WorkbenchSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} scope={scope} />
      </div></RevealType.Provider></OpenSettings.Provider>
    )
  }

  return (
    <OpenSettings.Provider value={openSettings}><RevealType.Provider value={revealType}><div className="h-screen w-full bg-background text-foreground overflow-hidden flex flex-col">
      <header className="flex items-center justify-between px-4 py-2 border-b h-14 shrink-0">
        <div className="flex items-center gap-4">
          <div className="text-lg">{workbenchLink}</div>
          <OntologyPicker />
          <Button aria-label="Toggle navigation" variant="ghost" size="icon" onClick={toggleLeft} className={cn(isLeftCollapsed && "text-muted-foreground")}>
            <PanelLeft className="h-5 w-5" />
          </Button>
        </div>
        
        <div className="flex-1 max-w-xl mx-4">
          <GlobalSearch ref={searchInputRef} diagramHref={diagramHref} />
        </div>

        <div className="flex items-center gap-2">
          <DevTelemetry />
          <Button variant="ghost" size="icon" onClick={toggleRight} className={cn(isRightCollapsed && "text-muted-foreground")}>
            <PanelRight className="h-5 w-5" />
          </Button>
          <LanguageSelect scope={scope} />
          <VocabularyToggle />
          <Button variant="ghost" size="icon" onClick={openSettings} title="Workbench settings" aria-label="Workbench settings">
            <Settings className="h-5 w-5" />
          </Button>
          <ThemeToggle />
        </div>
      </header>

      <div className="flex-1 overflow-hidden">
        <ResizablePanelGroup direction="horizontal" autoSaveId="ontology-workbench-layout">
          <ResizablePanel 
            ref={leftPanelRef}
            defaultSize={20} 
            minSize={15} 
            maxSize={30} 
            collapsible={true}
            onCollapse={() => setIsLeftCollapsed(true)}
            onExpand={() => setIsLeftCollapsed(false)}
            className="bg-muted/10"
          >
            <div className="h-full overflow-hidden">
              {navigator(!isLeftCollapsed)}
            </div>
          </ResizablePanel>
          
          <ResizableHandle withHandle />
          
          <ResizablePanel defaultSize={50} minSize={30}>
            <div className="h-full p-4 overflow-auto">
              {children}
            </div>
          </ResizablePanel>
          
          <ResizableHandle withHandle />
          
          <ResizablePanel 
            ref={rightPanelRef}
            defaultSize={30} 
            minSize={20} 
            maxSize={40} 
            collapsible={true}
            onCollapse={() => {
              setIsRightCollapsed(true)
              syncDetailsInUrl(true)
            }}
            onExpand={() => {
              setIsRightCollapsed(false)
              syncDetailsInUrl(false)
            }}
            className="bg-muted/10"
          >
             <div className="h-full overflow-hidden">
              {details || (entityIri ? <EntityDetailsPanel iri={entityIri} scope={scope} /> : <div className="p-4 text-muted-foreground text-sm">Entity Details</div>)}
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
      <WorkbenchSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} scope={scope} />
    </div></RevealType.Provider></OpenSettings.Provider>
  )
}
