# Curated ontologies

The **Ontology** picker opens the selected ontology's overview. The selection is part of the URL. Search, the type tree, entity details, inherited properties and diagrams follow it. Tabs and bookmarks can point at different ontologies. Switching starts a fresh overview, so save any diagram edits you want to keep before switching.

## Configure GraphDB

1. Create one **common application repository** (default ID: `workbench`) for all workbench state — saved diagram views for every ontology and shared application settings (such as hidden annotations). You do **not** create a separate view repository per ontology. Reuse your existing state repository if upgrading. Give the workbench writer read/write access to this repository, and give the ontology reader read access to the content repositories.
2. Provision and load each content repository using your normal GraphDB administration tools. On a five-repository GraphDB Free installation, one state repository leaves room for four content repositories. The catalog registers existing repositories and consumes no repository slot.
3. Give each ontology a stable ID, display label and GraphDB repository ID in a JSON catalog. Choose one of the IDs as `defaultId`. See [the FIBO and ACME example](../infra/ontologies/fibo-acme.json).
4. Set `ONTOLOGY_CATALOG_FILE` to that file and restart the backend. Compose mounts `infra/ontologies/` read-only under `/etc/ontology-workbench/ontologies/`. For a host-run backend, an optional `ontologies.local.json` in its working directory is also recognized. Without either file, the existing single-repository configuration continues to work, including Fuseki and embedded Oxigraph.

For a Compose installation with existing `fibo`, `acme` and `workbench` repositories, use these settings in `infra/.env`.

```dotenv
BACKEND_SPARQL_DRIVER=graphdb
GRAPHDB_ENDPOINT=http://graphdb:7200/repositories/fibo
WORKBENCH_GRAPHDB_ENDPOINT=http://graphdb:7200/repositories/workbench
ONTOLOGY_CATALOG_FILE=/etc/ontology-workbench/ontologies/fibo-acme.json
```

The optional Compose bootstrap service reuses the configured local state repository. Its ontology fixtures target `GRAPHDB_REPO` (normally `acme`). Changing the picker never runs bootstrap or imports data.

All catalog entries resolve to sibling repositories on the GraphDB server in `GRAPHDB_ENDPOINT`. For example, an entry with `"id": "enterprise"` and `"repository": "acme"` is opened with `?ontology=enterprise`. The ID and repository may differ. Keep IDs stable for bookmarks and saved diagrams. An entry can also set `defaultWorkspace` to a named graph IRI. An explicit `workspace` parameter selects a named graph within that repository.

Use `GRAPHDB_AUTH_BASIC` for the reader and `WORKBENCH_GRAPHDB_AUTH_BASIC` for the writer if authentication is enabled. The writer falls back to the existing credentials when no separate credential is configured. The earlier `DIAGRAMS_GRAPHDB_ENDPOINT` and `DIAGRAMS_GRAPHDB_AUTH_BASIC` variables remain supported. All workbench users on an installation see the same curated list. The public catalog contains IDs and labels only, with no connection details. The application rejects selections outside that list.

## Existing installations and saved work

Keep `GRAPHDB_ENDPOINT` pointing to the **original** ontology and keep the original state repository. The original ontology retains its workspace-scoped saved diagrams and browser layout preferences without a data migration. Other ontologies have independent diagram names and layout preferences. Two ontologies can each have a drawing called “Overview”. Removing an entry hides that ontology and leaves its data intact.

To change the landing ontology, change **only** `defaultId`. Opening the root URL uses that default. Older UI links containing a drawing, entity, center or workspace continue to open the original ontology while it remains listed. New links always identify the ontology. Unknown explicit IDs produce an error.

## API

`GET /ontologies` returns the ordered `ontologies` list, `defaultId`, and the optional `legacyOntologyId` for old bookmarks and preferences. Ontology data routes and diagram list/load/save routes accept `ontology=<id>` alongside the existing `workspace` and language parameters. API calls without an ontology use the configured default. A malformed or repeated ID returns HTTP 400 and an unlisted ID returns HTTP 404.
