"use client"

import type { OntologyScope } from "@/lib/ontology-scope"
import * as React from "react"
import { Check, Copy, Diamond, ListTree, Loader2 } from "lucide-react"
import { useRouter, useSearchParams } from "next/navigation"

import { RevealType } from "./hierarchy-navigation"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { useEntity } from "@/hooks/use-entity"
import { useIndividuals } from "@/hooks/use-individuals"
import { usePreferredLanguage } from "@/hooks/use-preferred-language"
import { pickByLanguage } from "@acme/shared"
import { useVocabulary } from "@/hooks/use-vocabulary"
import { readCenter } from "@/lib/url-state"
import { emitToast } from "@/lib/toast-events"
import { entityTypeLabel, isBuiltInVocabulary, plainDatatype, restrictionQualifier } from "@/lib/terms"
import { EntityDetails, LiteralValue, Restriction } from "@/types/entity"

interface EntityDetailsPanelProps {
  iri: string | null
  scope: OntologyScope
}

export function EntityDetailsPanel({ iri, scope }: EntityDetailsPanelProps) {
  const revealType = React.useContext(RevealType)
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

  const inspectOrigin = (origin: string) => {
    const params = new URLSearchParams(searchParams.toString())
    const center = readCenter(searchParams)
    if (center) params.set("center", center)
    params.set("entity", origin)
    params.set("details", "on")
    router.push(`?${params.toString()}`)
  }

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
  const restrictions: (Restriction & { inheritedFrom?: string })[] = [
    ...(entity.restrictions ?? []), ...(entity.inheritedRestrictions ?? [])
  ]
  restrictions.sort((a, b) => a.property.localeCompare(b.property) || Number(!!a.inheritedFrom) - Number(!!b.inheritedFrom))
  const properties = [...(entity.properties ?? [])].sort((a, b) => a.property.localeCompare(b.property)
    || Number(!!a.inheritedFrom) - Number(!!b.inheritedFrom))
  const ancestors = new Map(entity.ancestors?.map(a => [a.iri, a]))
  const sourceName = (iri: string) => ancestors.get(iri)?.label || iriDisplayName(iri)
  function renderValues<T extends { inheritedFrom?: string }>(
    items: T[], render: (values: T[]) => React.ReactNode
  ) {
    const groups = groupBy(items, item => item.inheritedFrom)
    const direct = groups.get(undefined)
    const sources = [...groups.keys()].filter((s): s is string => !!s).sort((a, b) =>
      (ancestors.get(a)?.distance ?? Infinity) - (ancestors.get(b)?.distance ?? Infinity)
      || sourceName(a).localeCompare(sourceName(b)) || a.localeCompare(b))
    return <>
      {direct && render(direct)}
      {sources.map(source => (
        <details key={JSON.stringify([iri, source])} className="mt-1 text-sm">
          <summary className="cursor-pointer text-muted-foreground" title={source}>
            Inherited from {sourceName(source)}
          </summary>
          <div className="ml-2 mt-1 space-y-1 border-l pl-3">
            {render(groups.get(source)!)}
            <button type="button" className="text-xs text-primary hover:underline"
              onClick={() => inspectOrigin(source)}>View {sourceName(source)} details</button>
          </div>
        </details>
      ))}
    </>
  }
  const renderAnnotations = () => {
    const annotationFields = (entity.annotations ?? [])
      .filter(a => a.values.length > 0)
      .filter(({ predicate }) => !omitRepeatedLabel || (
        predicate !== "http://www.w3.org/2000/01/rdf-schema#label" &&
        predicate !== "http://www.w3.org/2004/02/skos/core#prefLabel"
      ))
      .sort((a, b) => Number(b.predicate === definition) - Number(a.predicate === definition))
      .map(({ predicate, label, values }) => {
        const name = iriDisplayName(predicate)
        const title = label || (plain ? plainAttributeName(name) : name)
        const content = renderValues(values, terms => (
          <ul className="space-y-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {terms.map((term) => (
              <li key={JSON.stringify(term)} className="whitespace-pre-wrap">
                {term.language && <Badge variant="outline" className="mr-2">{term.language}</Badge>}
                {term.type === "iri" && /^https?:\/\//i.test(term.value)
                  ? <a href={term.value} target="_blank" rel="noreferrer" className="underline">{term.value}</a>
                  : <span lang={term.language} title={term.datatype}>{term.value}</span>}
              </li>
            ))}
          </ul>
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
          {entity.type === "class" && revealType && (
            <button type="button" className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
              onClick={() => revealType(entity.iri)}><ListTree size={15} />Show in type hierarchy</button>
          )}
        </div>

        <Separator />

        {renderAnnotations()}

        {/* Superclasses */}
        {entity.superclasses && entity.superclasses.length > 0 && (
          <Section title={t("superclasses")}>
            <div className="flex flex-wrap gap-2">
              {entity.superclasses.map((sc) => (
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

        {properties.length > 0 && (
          <Section title="Properties">
            <ul className="space-y-2 text-sm">
              {[...groupBy(properties, p => p.property)].map(([property, declarations]) => (
                <li key={property}>
                  <button type="button" className="text-primary hover:underline" onClick={() => navigateToEntity(property)}>
                    {iriDisplayName(property)}
                  </button>
                  {renderValues(declarations, rows => rows.map(p => p.range && (
                    <span key={JSON.stringify(p)} className="ml-1">{p.datatype
                      ? datatypeText(p.range, plain)
                      : <EntityChip iri={p.range} onClick={() => navigateToEntity(p.range!)} />}</span>
                  )))}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {restrictions.length > 0 && (
          <Section title={t("restrictions")}>
            <div className="space-y-3">
              {[...groupBy(restrictions, r => r.property)].map(([property, rules]) => (
                <div key={property}>
                  <button type="button" className="text-sm text-primary hover:underline" onClick={() => navigateToEntity(property)}>
                    {iriDisplayName(property)}
                  </button>
                  {renderValues(rules, rows => rows.map(r => (
                    <RestrictionItem key={JSON.stringify(r)} restriction={r} plain={plain} onNavigate={navigateToEntity} />
                  )))}
                </div>
              ))}
            </div>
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

      </div>
    </div>
  )
}

function groupBy<T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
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

function plainAttributeName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .split(" ")
    .map(word => /^[A-Z][a-z]/.test(word) ? word.toLowerCase() : word)
    .join(" ")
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
    <div className={`text-sm border rounded-md p-2 ${restriction.inheritedFrom ? "border-dashed bg-muted/30" : "bg-card"}`}>
      <div className="font-medium">
        {!plain && (
          <span className="text-muted-foreground text-xs">
            ({restriction.kind})
          </span>
        )}
      </div>
      
      <div className="pl-2 border-l-2 border-muted flex flex-wrap items-center gap-2">
        {plain && (
          <span className="text-xs text-muted-foreground">{restrictionQualifier(restriction)}</span>
        )}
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
