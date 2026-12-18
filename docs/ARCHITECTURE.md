# Architecture (Phase 1)

## Components
- **Frontend (Next.js + TS)**: 3-pane layout, diagrams of HTML node cards and SVG connectors that are placed and routed in the browser.
- **Backend (NestJS)**: SPARQL client to GraphDB, search API proxy, tree materializer, entity details normalizer, diagram view model.
- **Search**: Typesense/Meilisearch (or GraphDB FTS). 
- **Infra**: docker-compose (GraphDB, Typesense/Meili, Redis, backend, frontend).

## Key APIs
- `GET /search?q=&type=&limit=&offset=` (+ metadata filters `definedBy`, `namespace`, `propertyKind`, `instanceOf`, `deprecated`, `fields`, and `facets=true`; see packages/backend/README.md)
- `GET /types/tree?root=&depth=&workspace=`
- `GET /entities/annotation-properties?workspace=&lang=` lists declared/used annotation properties in the active ontology.
- `GET /entities/:iri?workspace=`
- `GET /diagram?center=&radius=1&workspace=`
- `GET /diagram/overview?workspace=&lang=&method=pitch|pagerank|hubs`
- `GET /diagrams?workspace=` lists names. `GET /diagrams/by-name?name=&workspace=` and `PUT /diagrams/by-name?name=&workspace=` load and save versioned diagram snapshots.
- `GET /settings` and `PUT /settings` read and update shared application settings (such as annotation IRIs excluded from the entity details side panel).

## Data Flow
GraphDB → Backend (SPARQL SELECT/CONSTRUCT) → Normalized JSON → Frontend.
Indexer job (backend) extracts labels/comments to search index.

## Ontologies and workspaces

The backend loads an admin-managed ontology catalog at startup. `GET /ontologies` publishes display labels and stable IDs. Each ontology request resolves its `ontology` parameter to a configured read-only repository client. A request-local context carries the selection through asynchronous SPARQL queries. Backend search indexes, class trees, individual lists and language caches include the ontology and workspace in their keys. The frontend also carries both through all requests, prefetches and query keys.

A workspace selects a named graph within the selected ontology repository. Unscoped requests use that repository's default query dataset. One common writable application repository (default ID `workbench`, configurable via `WORKBENCH_GRAPHDB_ENDPOINT`) stores all persisted workbench state across every ontology: named diagram snapshots (scoped by ontology and workspace) and shared application settings (such as excluded side-panel annotations). The original repository keeps its legacy diagram storage keys independently of the catalog default. See [configuring curated ontologies](ONTOLOGIES.md) for deployment and compatibility.

## Inheritance and diagram presentation

Fresh one-step diagrams start with up to 12 nodes including the focus, prioritizing direct links over inherited ones. The initial limit does not apply to two-step diagrams, overviews or saved selections. Snapshots distinguish initially omitted nodes from nodes hidden by the user. Only the latter can produce indirect links.

A small **+** marks nodes with more neighbors to explore. Hover over a node or focus it with the keyboard to see how many. Select the **+** to open the neighbor picker. The count excludes visible nodes and compact members. The backend batches one-step lookups for the boundary and returns distinct direct and inherited neighbor IDs under the same limits as expansion. The browser combines these with known links in the diagram and updates the counts as visibility changes. The node count in the header opens visibility controls for the whole diagram, including disconnected nodes. Hovering over a concept or an attribute shows its preferred-language definition (`skos:definition` or `rdfs:comment`) in a popover tooltip instead of raw IRI text.

For a single focus and its immediate neighbors, the layout places incoming and outgoing links beside the focus and the hierarchy above and below it. Wide sibling groups share a central line. Resizing the canvas refits an automatically positioned view while preserving manual pans and zooms. A fitted view shows lines and labels as well as nodes. When nodes grow beyond a view that showed the whole diagram, it is fitted again.

Other diagrams are the result of a search (`diagram-arrangement.ts`). It moves one node at a time to the cheapest of several places. A single price list covers overlaps, lines behind nodes, crossings, line length, room for labels, size beyond the canvas and ignored directions. Ignoring a preferred direction always costs less than a crossing, so preferences decide between diagrams that are about equally readable. The search starts from several arrangements and keeps the best one. Then it takes out small groups of connected nodes and places them again where that improves the diagram. It pauses regularly to keep the page responsive. Links from a node to itself get space at its top right corner. Nodes without links go below the others. The same search places nodes that are added later, but it moves only those. When a node grows, it pushes away only the nodes in its way. Connected nodes then keep the space for the label between them, as far as they had it before.

A node's position refers to its text. The outline extends evenly above and below the text to make room for many links, as far as other nodes allow. More links therefore never move a node, and older snapshots keep their arrangement.

Every link comes with the declared inverse of its property (`owl:inverseOf` in either direction, or the property itself if it is symmetric). The router uses it to turn a link around when it would otherwise read from right to left or upwards. Source, target and cardinality keep their declared meaning. The router finds the possible spots for all labels first and then chooses them together, so that labels can make way for each other. The more of a label a node would hide, the more a spot costs.

The graph store resolves named ancestors with SPARQL `rdfs:subClassOf*`. Declaration-sensitive queries request explicit statements from GraphDB, including when a repository has inference enabled. This preserves the difference between a direct superclass and a transitive ancestor. The backend looks up restrictions and domain/range declarations on those owners and returns the declaring class IRI with each inherited member. This works with the bundled GraphDB empty ruleset, Oxigraph and Fuseki. The details panel can also show an ancestor’s descriptive annotations with a source link. These annotations provide reading context and stay attached to their original subject in the ontology.

The frontend keeps inherited relationships and fields on a subclass until visible subclass arrows connect it to the declaring class. When adding neighbors, direct parent IRIs from the diagram response connect classes brought in from separate neighborhoods. Hiding an intermediate class restores the inherited member.

The **Show inherited** and **Show indirect** filters also remove nodes that lose their last visible connection, except for the focus. Turning a filter back on restores those nodes without changing the manually hidden set. Indirect labels name the hidden steps between the visible endpoints. Consecutive subclass links and repetitions of the same explicitly declared OWL transitive property display as one step. Hovering over the label reveals the full path. Named snapshots persist the graph, filters and manual visibility in the diagrams repository.

## Overview selection

The backend reads explicit class and relationship declarations from the requested graph. PageRank uses a weighted, bidirectional projection of the named classes with one link per distinct pair. Domain associations receive weight 3 and subclass links weight 1. Its random walk uses a uniform restart probability of 0.15 and redistributes the mass of isolated classes uniformly. The diagram displays the original relationship direction and predicate. [PageRank paper](https://storm.cis.fordham.edu/~gweiss/selected-papers/classic-pagerank-paper.pdf)

Elevator pitch combines PageRank with the gain in previously uncovered neighbors and outgoing predicates. Classes from namespaces already represented receive a smaller score. A multi-source breadth-first search measures the cost of connecting the next concept, and its intermediate classes count toward the node budget. Disconnected components can contribute separate groups. The edge budget reserves space for the connecting paths before including other relationships. The browser selects up to three examples from the visible diagram for the reading list.
