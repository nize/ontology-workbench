// Keep the field meaningful when all its values come from ancestors.
export function splitInheritedValues<T extends { inheritedFrom?: string }>(
  items: T[], compareOrigins: (a: string, b: string) => number
) {
  const visible = items.filter(item => !item.inheritedFrom)
  const additional = items.filter(item => item.inheritedFrom)
    .sort((a, b) => compareOrigins(a.inheritedFrom!, b.inheritedFrom!))
  if (!visible.length && additional.length) visible.push(additional.shift()!)
  return { visible, additional }
}
