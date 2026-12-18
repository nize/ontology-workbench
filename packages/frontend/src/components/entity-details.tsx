"use client"

import type { OntologyScope } from "@/lib/ontology-scope"
import * as React from "react"
import { Check, Copy, Diamond, EyeOff, ListTree, Loader2 } from "lucide-react"
import Link from "next/link"
import { definitionLinks } from "@/lib/definition-links"
import { useRouter, useSearchParams } from "next/navigation"

import { RevealType } from "./hierarchy-navigation"
import { OpenSettings } from "./workbench-settings"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { useEntity } from "@/hooks/use-entity"
import { useIndividuals } from "@/hooks/use-individuals"
import { usePreferredLanguage } from "@/hooks/use-preferred-language"
import { pickByLanguage } from "@acme/shared"
import { useVocabulary } from "@/hooks/use-vocabulary"
import { useWorkbenchSettings } from "@/hooks/use-workbench-settings"
import { filterVisibleAnnotations } from "@/lib/workbench-settings"
import { entityRelationships, type RelationshipFacts } from "@/lib/entity-relationships"
import { splitInheritedValues } from "@/lib/inherited-values"
import { readCenter } from "@/lib/url-state"
import { emitToast } from "@/lib/toast-events"
import { entityTypeLabel, isBuiltInVocabulary, plainAttributeName, plainDatatype, owlRestrictionPredicate, restrictionQualifier } from "@/lib/terms"
import { EntityDetails, LiteralValue, Restriction } from "@/types/entity"

interface EntityDetailsPanelProps {
  iri: string | null
  scope: OntologyScope
}

export function EntityDetailsPanel({ iri, scope }: EntityDetailsPanelProps) {
  const revealType = React.useContext(RevealType)
  const openSettings = React.useContext(OpenSettings)
  const { excludedSet } = useWorkbenchSettings()
  const { data: entity, isLoading, error, refetch } = useEntity(iri, scope)
  const router = useRouter()
  const searchParams = useSearchParams()
  const { vocabulary, t } = useVocabulary()
  const lang = usePreferredLanguage()
  const plain = vocabulary === "plain"

  const navigateToEntity = (iri: string) => {
    const params = new URLSearchParams(searchParams.toString())
    params.set("center", iri)
    params.set("entity", iri)
    params.set("pane", "diagram")
    params.set("details", "on")
    router.push(`?${params.toString()}`)
  }

  const originHref = (origin: string) => {
    const params = new URLSearchParams(searchParams.toString())
    const center = readCenter(searchParams)
    if (center) params.set("center", center)
    params.set("entity", origin)
    params.set("details", "on")
    return `?${params.toString()}`
  }
  const inspectOrigin = (origin: string) => router.push(originHref(origin))

  // In plain mode drop owl:Class / owl:NamedIndividual and friends; they only restate the badge.
  const visibleTypes = (entity?.types ?? []).filter((type) => !plain || !isBuiltInVocabulary(type))

  if (!iri) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        Select an entity to view details
      </div>
    )
  }

  if (isLoading) {
    return <EntitySkeleton />
  }

  if (error || !entity) {
    return (
      <div className="flex h-full items-center justify-center text-destructive">
        <div className="text-center space-y-2">
          <div>Error loading entity details.</div>
          <Button size="sm" variant="outline" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      </div>
    )
  }

  const entityTitle = getLabel(entity, lang)
  const omitRepeatedLabel = plain && entity.labels.length === 1 && entity.labels[0].value === entityTitle
  const definition = "http://www.w3.org/2004/02/skos/core#definition"
  const relationships = entityRelationships(entity)
  const ancestors = new Map(entity.ancestors?.map(a => [a.iri, a]))
  const sourceName = (iri: string) => ancestors.get(iri)?.label || iriDisplayName(iri)
  const originLink = (source: string) => (
    <button type="button" title={source} onClick={() => inspectOrigin(source)}
      className="block rounded-sm text-left text-xs text-muted-foreground [&:hover>span]:decoration-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      {t("inheritedFrom")}{" "}
      <span className="font-medium text-blue-700 underline underline-offset-2 dark:text-blue-300">
        {sourceName(source)}
      </span>
    </button>
  )
  const directParents = entity.superclasses
  function renderValues<T extends { inheritedFrom?: string }>(
    items: T[], field: string, render: (value: T) => React.ReactNode
  ) {
    const { visible, inherited } = splitInheritedValues(items, ancestors, directParents)
    const row = (item: T) => {
      const source = item.inheritedFrom
      return <div key={JSON.stringify(item)}>
        {render(item)}
        {source && originLink(source)}
      </div>
    }
    return <>
      {visible.map(row)}
      {inherited.length > 0 && <details key={iri} className="group mt-1 text-sm">
        <summary className="cursor-pointer text-muted-foreground">
          <span className="group-open:hidden">{t("showInherited")}</span>
          <span className="hidden group-open:inline">{t("hideInherited")}</span>
          <span className="sr-only"> — {field}</span>
        </summary>
        <div className="ml-2 mt-1 space-y-2 border-l pl-3">{inherited.map(row)}</div>
      </details>}
    </>
  }

  const renderRelationship = (row: (typeof relationships.visible)[number]) => {
    const header = <button type="button" className="font-medium text-primary hover:underline"
      onClick={() => navigateToEntity(row.property)}>{iriDisplayName(row.property)}</button>
    const block = (facts: RelationshipFacts, first: boolean) => {
      const ranges = [...new Map(facts.declarations.filter(p => p.range).map(p => [p.range!, p])).entries()]
      const source = facts.inheritedFrom
      return <div key={source || "direct"} className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          {first && header}
          {ranges.length > 0 && <span className="text-muted-foreground">{plain ? (first ? "→" : "Target") : "rdfs:range"}</span>}
          {ranges.map(([range, p]) => p.datatype
            ? <span key={range}>{datatypeText(range, plain)}</span>
            : <EntityChip key={range} iri={range} onClick={() => navigateToEntity(range)} />)}
        </div>
        {facts.restrictions.map(r => <RestrictionItem key={JSON.stringify(r)} restriction={r}
          plain={plain} onNavigate={navigateToEntity} />)}
        {source && originLink(source)}
      </div>
    }
    return <li key={JSON.stringify([iri, row.property])} className="space-y-1 rounded-md border p-2 text-sm">
      {row.direct ? <>
        {block(row.direct, true)}
        {row.inherited.length > 0 && <details>
          <summary className="cursor-pointer text-muted-foreground">{t(plain ? "showInheritedRelationships" : "showInherited")}<span className="sr-only"> for {iriDisplayName(row.property)}</span></summary>
          <div className="space-y-2 border-l pl-3">{row.inherited.map(f => block(f, false))}</div>
        </details>}
      </> : row.inherited.map((f, index) => block(f, index === 0))}
    </li>
  }

  const candidateAnnotations = (entity.annotations ?? [])
    .filter(a => a.values.length > 0)
    .filter(({ predicate }) => !omitRepeatedLabel || (
      predicate !== "http://www.w3.org/2000/01/rdf-schema#label" &&
      predicate !== "http://www.w3.org/2004/02/skos/core#prefLabel"
    ))
  const { visible: visibleAnnotations, hiddenCount: hiddenAnnotationCount } = filterVisibleAnnotations(
    candidateAnnotations,
    excludedSet
  )

  const renderAnnotations = () => {
    const annotationFields = visibleAnnotations
      .sort((a, b) => Number(b.predicate === definition) - Number(a.predicate === definition))
      .map(({ predicate, label, values }) => {
        const name = iriDisplayName(predicate)
        const title = label || (plain ? plainAttributeName(name) : name)
        const content = renderValues(values, title, term => (
          <div className="whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {term.language && <Badge variant="outline" className="mr-2">{term.language}</Badge>}
            {term.type === "iri" && /^https?:\/\//i.test(term.value)
              ? <a href={term.value} target="_blank" rel="noreferrer" className="underline">{term.value}</a>
              : <span lang={term.language} title={term.datatype}>
                  {term.type === "literal" && (predicate === definition || predicate === "http://www.w3.org/2000/01/rdf-schema#comment")
                    ? definitionLinks(term.value, entity.ancestors ?? [], term.inheritedFrom).map((part, index) =>
                      part.iri ? <Link key={index} href={originHref(part.iri)} prefetch={false} title={part.iri}
                        className="text-blue-700 underline underline-offset-2 hover:decoration-2 dark:text-blue-300">
                        {part.text}
                      </Link> : part.text)
                    : term.value}
                </span>}
          </div>
        ))
        return plain ? (
          <Section key={predicate} title={<span title={predicate}>{title}</span>}>{content}</Section>
        ) : (
          <div key={predicate}>
            <h4 className="text-sm font-medium [overflow-wrap:anywhere]" title={predicate}>{title}</h4>
            {content}
          </div>
        )
      })

    return plain ? annotationFields : annotationFields.length > 0 && (
      <Section title="Annotations">
        <div className="space-y-3">{annotationFields}</div>
      </Section>
    )
  }

  return (
    <div className="h-full overflow-y-auto [overflow-wrap:anywhere]">
      <div className="space-y-6 p-4">
        {/* Header */}
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <h2 className="min-w-0 text-2xl font-bold break-words">
              {entityTitle}
            </h2>
            <div className="flex shrink-0 items-center gap-1 pt-1">
              <Badge variant="outline" className="uppercase">
                {entityTypeLabel(entity.type, vocabulary)}
              </Badge>
              <CopyIriButton iri={entity.iri} label={t("copyIri")} />
            </div>
          </div>
          {plain && directParents.length > 0 && (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
              <span className="text-muted-foreground">{t("superclasses")}</span>
              {directParents.map(parent => (
                <button key={parent} type="button" title={parent}
                  className="max-w-full text-left font-medium text-primary underline underline-offset-2 hover:decoration-2"
                  onClick={() => navigateToEntity(parent)}>
                  {ancestors.get(parent)?.label?.trim() || plainAttributeName(iriDisplayName(parent))}
                </button>
              ))}
            </div>
          )}
          {entity.type === "class" && revealType && (
            <button type="button" className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
              onClick={() => revealType(entity.iri)}><ListTree size={15} />Show in type hierarchy</button>
          )}
        </div>

        <Separator />

        {renderAnnotations()}

        {/* Superclasses */}
        {!plain && directParents.length > 0 && (
          <Section title={t("superclasses")}>
            <div className="flex flex-wrap gap-2">
              {directParents.map((sc) => (
                <EntityChip key={sc} iri={sc} onClick={() => navigateToEntity(sc)} />
              ))}
            </div>
          </Section>
        )}

        {/* SubPropertyOf */}
        {entity.subPropertyOf && entity.subPropertyOf.length > 0 && (
          <Section title={t("subPropertyOf")}>
            <div className="flex flex-wrap gap-2">
              {entity.subPropertyOf.map((sp) => (
                <EntityChip key={sp} iri={sp} onClick={() => navigateToEntity(sp)} />
              ))}
            </div>
          </Section>
        )}

        {/* Domain */}
        {entity.domain && entity.domain.length > 0 && (
          <Section title={t("domain")}>
            <div className="flex flex-wrap gap-2">
              {entity.domain.map((d) => (
                <EntityChip key={d} iri={d} onClick={() => navigateToEntity(d)} />
              ))}
            </div>
          </Section>
        )}

        {/* Range */}
        {entity.range && entity.range.length > 0 && (
          <Section title={t("range")}>
            <div className="flex flex-wrap gap-2">
              {entity.range.map((r) => (
                <EntityChip key={r} iri={r} onClick={() => navigateToEntity(r)} />
              ))}
            </div>
          </Section>
        )}

        {(relationships.visible.length > 0 || relationships.inherited.length > 0) && (
          <Section title="Relationships">
            {relationships.visible.length > 0 && <ul className="space-y-2">{relationships.visible.map(renderRelationship)}</ul>}
            {relationships.inherited.length > 0 && <details key={iri} className="group mt-2 text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                <span className="group-open:hidden">{t("showInheritedRelationships")}</span>
                <span className="hidden group-open:inline">{t("hideInheritedRelationships")}</span>
              </summary>
              <ul className="mt-2 space-y-2">{relationships.inherited.map(renderRelationship)}</ul>
            </details>}
          </Section>
        )}

        {/* Individuals (for classes) */}
        {entity.type === 'class' && (
          <ClassIndividuals classIri={entity.iri} scope={scope} onNavigate={navigateToEntity} />
        )}

        {/* Types (for individuals) */}
        {visibleTypes.length > 0 && (
          <Section title={t("types")}>
             <div className="flex flex-wrap gap-2">
              {visibleTypes.map((t) => (
                <EntityChip key={t} iri={t} onClick={() => navigateToEntity(t)} />
              ))}
            </div>
          </Section>
        )}

        {openSettings && (
          <div className="border-t pt-3">
            <button
              type="button"
              onClick={openSettings}
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground hover:underline"
            >
              <EyeOff className="h-3.5 w-3.5" />
              {hiddenAnnotationCount > 0
                ? `${hiddenAnnotationCount} ${hiddenAnnotationCount === 1 ? "annotation" : "annotations"} hidden · Manage`
                : "Manage hidden annotations"}
            </button>
          </div>
        )}

      </div>
    </div>
  )
}

const PANEL_INDIVIDUALS_PAGE_SIZE = 25

function ClassIndividuals({
  classIri,
  scope,
  onNavigate
}: {
  classIri: string
  scope: OntologyScope
  onNavigate: (iri: string) => void
}) {
  const { data, isLoading, isError, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useIndividuals(classIri, PANEL_INDIVIDUALS_PAGE_SIZE, scope)
  const { t } = useVocabulary()

  if (isLoading) {
    return (
      <Section title={t("individuals")}>
        <Skeleton className="h-6 w-1/2" />
      </Section>
    )
  }

  const total = data?.pages[0]?.total ?? 0
  if (isError || total === 0) {
    return null
  }

  const items = data?.pages.flatMap((page) => page.items) ?? []
  const remaining = total - items.length

  return (
    <Section title={`${t("individuals")} (${total})`}>
      <ul className="space-y-0.5">
        {items.map((individual) => (
          <li key={individual.iri}>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-sm px-1 py-0.5 text-left text-sm hover:bg-accent/50"
              onClick={() => onNavigate(individual.iri)}
              title={individual.iri}
            >
              <Diamond className="h-3 w-3 shrink-0 text-violet-600 dark:text-violet-400" />
              <span className="truncate italic">{individual.label}</span>
            </button>
          </li>
        ))}
      </ul>
      {hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-1 text-xs text-primary"
          disabled={isFetchingNextPage}
          onClick={() => fetchNextPage()}
        >
          {isFetchingNextPage && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
          Show {Math.min(PANEL_INDIVIDUALS_PAGE_SIZE, remaining)} more
          <span className="ml-1 text-muted-foreground">({items.length} of {total})</span>
        </Button>
      )}
    </Section>
  )
}

function Section({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
      {children}
    </div>
  )
}

function iriDisplayName(iri: string): string {
  const name = iri.split(/[#/]/).pop()
  return name ? name.replace(/([\p{L}\p{N}])\+(?=[\p{L}\p{N}])/gu, "$1 ") : iri
}

function EntityChip({ iri, onClick }: { iri: string; onClick: () => void }) {
  const label = iriDisplayName(iri)
  
  return (
    <Badge 
      variant="secondary" 
      className="max-w-full cursor-pointer hover:bg-secondary/80 transition-colors"
      onClick={onClick}
    >
      {label}
    </Badge>
  )
}

function RestrictionItem({ 
  restriction, 
  plain,
  onNavigate
}: {
  restriction: Restriction & { inheritedFrom?: string };
  plain: boolean;
  onNavigate: (iri: string) => void 
}) {


  let content: React.ReactNode

  if (restriction.kind === 'some' || restriction.kind === 'all') {
    content = restriction.target.type === 'iri' ? (
      <EntityChip iri={restriction.target.value} onClick={() => onNavigate(restriction.target.value)} />
    ) : (
      <span className="text-muted-foreground">{datatypeText(restriction.target.value, plain)}</span>
    )
  } else if (restriction.kind === 'hasValue') {
    content = restriction.value.type === 'iri' ? (
      <EntityChip iri={restriction.value.value} onClick={() => onNavigate(restriction.value.value)} />
    ) : (
      <span className="text-muted-foreground">"{restriction.value.value}"</span>
    )
  } else {
    // min, max, exact
    const r = restriction as Extract<Restriction, { kind: 'min' | 'max' | 'exact' }>;
    const target = r.target;
    content = (
      <div className="flex items-center gap-2">
        {!plain && <span>{r.cardinality}</span>}
        {!plain && target && <span className="text-muted-foreground">
          {target.type === "datatype" ? "owl:onDataRange" : "owl:onClass"}
        </span>}
        {target && (
            target.type === 'iri' ? (
              <EntityChip iri={target.value} onClick={() => onNavigate(target.value)} />
            ) : (
              <span className="text-muted-foreground">{datatypeText(target.value, plain)}</span>
            )
        )}
      </div>
    )
  }

  return (
    <div className="ml-2 border-l pl-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-muted-foreground">{plain ? restrictionQualifier(restriction) : owlRestrictionPredicate(restriction)}</span>
        {content}
      </div>
    </div>
  )
}

function datatypeText(iri: string, plain: boolean): string {
  return (plain && plainDatatype(iri)) || iri
}

function getLabel(entity: EntityDetails, lang: string): string {
  const preferred = pickByLanguage(entity.labels ?? [], lang)
  if (preferred) {
    return preferred.value
  }
  // Fallback to IRI fragment
  return iriDisplayName(entity.iri)
}

function EntitySkeleton() {
  return (
    <div className="space-y-6 p-4">
      <div className="space-y-2">
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-4 w-1/4" />
        <Skeleton className="h-10 w-full" />
      </div>
      <Separator />
      <div className="space-y-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-20 w-full" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-20" />
        <div className="flex gap-2">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-6 w-32" />
        </div>
      </div>
    </div>
  )
}

function CopyIriButton({ iri, label }: { iri: string; label: string }) {
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(iri)
      setCopied(true)
    } catch {
      emitToast({ title: "Could not copy", message: iri })
    }
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-6 w-6 text-muted-foreground"
      onClick={copy}
      title={label}
      aria-label={label}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
    </Button>
  )
}
