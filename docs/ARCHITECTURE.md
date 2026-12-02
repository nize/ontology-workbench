# Architecture (Phase 1)

## Components
- **Frontend (Next.js + TS)**: 3-pane layout, ELK layered placement in a web worker, HTML node cards and SVG connectors.
- **Backend (NestJS)**: SPARQL client to GraphDB, search API proxy, tree materializer, entity details normalizer, diagram view model.
- **Search**: Typesense/Meilisearch (or GraphDB FTS). 
- **Infra**: docker-compose (GraphDB, Typesense/Meili, Redis, backend, frontend).

## Key APIs
- `GET /search?q=&type=&limit=&offset=` (+ metadata filters `definedBy`, `namespace`, `propertyKind`, `instanceOf`, `deprecated`, `fields`, and `facets=true`; see packages/backend/README.md)
- `GET /types/tree?root=&depth=&workspace=`
- `GET /entities/:iri?workspace=`
- `GET /diagram?center=&radius=1&workspace=`
- `GET /diagram/overview?workspace=&lang=&method=pitch|pagerank|hubs`
- `GET /diagrams?workspace=` lists names. `GET /diagrams/by-name?name=&workspace=` and `PUT /diagrams/by-name?name=&workspace=` load and save versioned diagram snapshots.

## Data Flow
GraphDB → Backend (SPARQL SELECT/CONSTRUCT) → Normalized JSON → Frontend.
Indexer job (backend) extracts labels/comments to search index.

## Workspaces
Ontology queries read the requested named graph or the configured default workspace.
Named diagram snapshots live in a separate writable repository, with names scoped to
the ontology workspace. Omitting both the workspace parameter and `DEFAULT_WORKSPACE`
uses the default ontology graph.


## Inheritance and diagram presentation

The graph store resolves named ancestors with SPARQL `rdfs:subClassOf*`. Declaration-sensitive queries request explicit statements from GraphDB, including when a repository has inference enabled. This preserves the difference between a direct superclass and a transitive ancestor. The backend looks up restrictions and domain/range declarations on those owners and returns the declaring class IRI with each inherited member. This works with the bundled GraphDB empty ruleset, Oxigraph and Fuseki. The details panel can also show an ancestor’s descriptive annotations with a source link. These annotations provide reading context and stay attached to their original subject in the ontology.

The frontend uses the visible node set to decide where a declaration appears. Hiding or restoring a superclass can move its relationship onto or off a subclass. Folding members, deriving a path through hidden nodes, ranking the overview and arranging nodes are diagram operations. Named snapshots persist in the diagrams repository.

## Overview selection

The backend reads explicit class and relationship declarations from the requested graph. PageRank uses a weighted, bidirectional projection of the named classes with one link per distinct pair. Domain associations receive weight 3 and subclass links weight 1. Its random walk uses a uniform restart probability of 0.15 and redistributes the mass of isolated classes uniformly. The diagram displays the original relationship direction and predicate. [PageRank paper](https://storm.cis.fordham.edu/~gweiss/selected-papers/classic-pagerank-paper.pdf)

Elevator pitch combines PageRank with the gain in previously uncovered neighbors and outgoing predicates. Classes from namespaces already represented receive a smaller score. A multi-source breadth-first search measures the cost of connecting the next concept, and its intermediate classes count toward the node budget. Disconnected components can contribute separate groups. The edge budget reserves space for the connecting paths before including other relationships. The browser selects up to three examples from the visible diagram for the reading list.
