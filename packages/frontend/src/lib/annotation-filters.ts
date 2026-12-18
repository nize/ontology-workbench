import type { EntityAnnotation } from "@acme/shared"

const VALID_IRI = /^[a-zA-Z][a-zA-Z0-9+.-]*:[^\s<>"{}|\\^`]+$/
const MAX_IRI_LENGTH = 2048

export function isValidAnnotationIri(value: string): boolean {
  const trimmed = value.trim()
  return Boolean(trimmed)
    && trimmed.length <= MAX_IRI_LENGTH
    && !/[\u0000-\u001f\u007f]/u.test(trimmed)
    && VALID_IRI.test(trimmed)
}

export function filterVisibleAnnotations<T extends Pick<EntityAnnotation, "predicate" | "values">>(
  annotations: readonly T[],
  excluded: ReadonlySet<string>
): { visible: T[]; hiddenCount: number } {
  const visible: T[] = []
  let hiddenCount = 0
  for (const annotation of annotations) {
    if (excluded.has(annotation.predicate)) {
      if (annotation.values.length > 0) hiddenCount += 1
      continue
    }
    visible.push(annotation)
  }
  return { visible, hiddenCount }
}
