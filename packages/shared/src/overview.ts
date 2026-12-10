export const OVERVIEW_METHODS = ['pitch', 'pagerank', 'hubs'] as const;
export type OverviewMethod = (typeof OVERVIEW_METHODS)[number];

export function isOverviewMethod(value: unknown): value is OverviewMethod {
  return OVERVIEW_METHODS.some(method => method === value);
}

export const OVERVIEW_SIZES = ['12', '24', '60', '120'] as const;
export type OverviewSize = (typeof OVERVIEW_SIZES)[number];

export const DEFAULT_OVERVIEW_SIZE: OverviewSize = '24';
export const DEFAULT_OVERVIEW_METHOD = 'pitch' as const;

export function isOverviewSize(value: unknown): value is OverviewSize {
  return OVERVIEW_SIZES.some(size => size === value);
}

export function overviewLimits(size: OverviewSize) {
  return { nodes: Number(size), edges: Number(size) / 12 * 40 };
}
