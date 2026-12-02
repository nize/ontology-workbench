/** Namespace shared by search facets and overview selection. URNs use the last colon. */
export function namespaceOf(iri: string): string {
  const cut = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/'));
  if (cut >= 0) return iri.slice(0, cut + 1);
  const colon = iri.lastIndexOf(':');
  return colon >= 0 ? iri.slice(0, colon + 1) : iri;
}
