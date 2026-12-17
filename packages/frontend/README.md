# Frontend

## Stack
- Next.js, React, Tailwind, shadcn/ui, TanStack Query, HTML node cards and SVG connectors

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

New neighbors take the best free place near the nodes they are connected to. Nodes that are already in the diagram stay where they are. Use **Arrange diagram** to lay out everything again. Nodes with many relationships are taller, which gives every line and label its own place.

Where the ontology declares an inverse for a property, the diagram shows the label that reads left to right or top to bottom. A relationship stated with both properties is one line. Hover over its label to see what the ontology declares.

By default, nodes show just their names. Classes are rounded rectangles and individuals are violet ovals. Select a node to inspect its properties in the details panel.

Turn on **View → Compact mode** to show properties inside classes. Leaf parts move into their wholes, and individual values move into their classifiers or enumerations. Shared members, the diagram focus, expanded nodes and members with other visible links stay on the canvas. Click an inline member to inspect it. Use **Show more** to read a longer list, or **Show as nodes** to restore the member nodes and their arrows for one class. **Fold members** brings them back inside.

**View** also lets you toggle cardinalities and choose a preferred source-to-target direction for a relationship. By default, superclasses go above their subclasses and wholes above their parts. A preferred direction counts for less than a crossing, so the layout ignores it where the diagram would become harder to read. Cardinalities appear next to the node they count, or beside inline members. Layout preferences are stored per workspace in the browser.

Open **Diagrams** to save or load a named snapshot of the current workspace. Snapshots include the graph, node positions, zoom and pan, hidden and expanded nodes, compact mode, member lists and layout preferences.
