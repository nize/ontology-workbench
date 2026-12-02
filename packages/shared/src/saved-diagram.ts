import type { DiagramResponse } from './index.js';

/** A named, versioned snapshot of the editor, including manually placed nodes. */
export interface SavedDiagram {
  version: 1;
  graph: DiagramResponse;
  positions: Record<string, { x: number; y: number }>;
  viewport?: { x: number; y: number; zoom: number };
  hiddenIds: string[];
  expandedIds: string[];
  unfoldedIds: string[];
  options: { cardinalities: boolean; uml: boolean };
  layoutPreferences: Record<string, 'up' | 'down' | 'left' | 'right'>;
}
