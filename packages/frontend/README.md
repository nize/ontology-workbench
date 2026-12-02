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

The initial overview shows up to 12 named classes and 40 relationships from the current workspace. Use **Method** above the diagram to change how it selects concepts.

- **Elevator pitch** starts with a class that describes many relationships. It adds concepts that cover new neighbors, outgoing properties and vocabularies, and includes the intermediate classes along short connecting paths. It shows a representative relationship for each pair. The **Key relationships** list lets you read examples and click either concept to open its details.
- **PageRank** follows links between classes in both directions. A link to an influential class contributes more to its neighbor’s score. A domain relationship carries three times the weight of a subclass link. This makes it possible to surface concepts that many other important concepts rely on.
- **Hubs & hierarchy** uses the original ranking. It combines the logarithm of the relationship count with a bonus for proximity to a hierarchy root.

The URL records the chosen method. Named diagrams keep their original selection and layout when reopened. Select a class in the tree or search to open its neighborhood.

Click a node to inspect it in the details panel. Hover over the node or focus its title with the keyboard to add its neighbors, focus the diagram there, or hide it. Drag the node title to move it. Drag the background to pan, or use the wheel to zoom. The bottom-right controls arrange and fit the diagram.

The graph view shows classes as rounded rectangles and individuals as violet ovals. Neighborhoods preview inherited fields when the declaring class is absent. Elevator pitch starts with fields folded. Click the field count on a node to see its declarations. Cardinalities appear near the target ends of the arrows.

Open **View** to toggle cardinalities, switch to UML cards, and choose a source-to-target direction for a relationship. Layout preferences are stored per workspace in the browser. UML cards can fold part relationships and individual memberships into rows. Use **Unfold members** to display those nodes and relationships on the canvas.

Open **Diagrams** to save or load a named snapshot of the current workspace. Snapshots include the graph as displayed at save time, node positions, zoom and pan, hidden and expanded nodes, UML folds, and layout preferences.
