import type { DiagramResponse } from './index.js';

/** A named, versioned snapshot of the editor, including manually placed nodes. */
export interface SavedDiagram {
  version: 1;
  graph: DiagramResponse;
  positions: Record<string, { x: number; y: number }>;
  viewport?: { x: number; y: number; zoom: number };
  hiddenIds: string[];
  /** One-step candidates omitted at opening and not yet shown by the user. */
  omittedIds?: string[];
  expandedIds: string[];
  unfoldedIds: string[];
  allRowIds?: string[];
  /** Version 1 stores compact mode under the original uml key. */
  options: { cardinalities: boolean; uml: boolean; showInherited?: boolean; showIndirect?: boolean };
  layoutPreferences: Record<string, 'up' | 'down' | 'left' | 'right'>;
}
