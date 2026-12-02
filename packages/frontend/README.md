# Frontend

## Stack
- Next.js, React, Tailwind, shadcn/ui, TanStack Query, ELK (elkjs), HTML node cards and SVG connectors

## Env
Create `.env`:

NEXT_PUBLIC_API_BASE=http://localhost:4000
NEXT_PUBLIC_DEFAULT_WORKSPACE=main

## Dev

pnpm i
pnpm dev

## Build

pnpm build && pnpm start

The development server writes its bundles to `.next-dev`. A production build uses `.next`, so it can run alongside the live development server.

## Diagram editor

The initial overview shows up to 12 named classes and 40 relationships. Classes rank by the logarithm of their relationship count plus a bonus for proximity to a hierarchy root. Select a class in the tree or search to open its neighborhood.

Click a node to inspect it in the details panel. Hover over the node or focus its title with the keyboard to add its neighbors, focus the diagram there, or hide it. Drag the node title to move it. Drag the background to pan, or use the wheel to zoom. The bottom-right controls arrange and fit the diagram.

The graph view shows classes as rounded rectangles and individuals as violet ovals. It previews inherited fields when the declaring class is absent. Click the field count on a node to see the rest. Cardinalities appear near the target ends of the arrows.

Open **View** to toggle cardinalities, switch to UML cards, and choose a source-to-target direction for a relationship. Layout preferences are stored per workspace in the browser. UML cards can fold part relationships and individual memberships into rows. Use **Unfold members** to display those nodes and relationships on the canvas.

Open **Diagrams** to save or load a named snapshot of the current workspace. Snapshots include the graph as displayed at save time, node positions, zoom and pan, hidden and expanded nodes, UML folds, and layout preferences.
