export const OVERVIEW_METHODS = ['pitch', 'pagerank', 'hubs'] as const;
export type OverviewMethod = (typeof OVERVIEW_METHODS)[number];

export function isOverviewMethod(value: unknown): value is OverviewMethod {
  return OVERVIEW_METHODS.some(method => method === value);
}
