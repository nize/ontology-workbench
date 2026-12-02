#!/bin/sh
# Creates the ontology and diagram repositories and loads the ontology fixtures.
# --reset recreates only the ontology repository.
#
# Usage: infra/graphdb/init.sh [--reset]
#
# Env:
#   GRAPHDB_URL       GraphDB base URL (default http://localhost:7200)
#   GRAPHDB_REPO      Ontology repository id (default acme)
#   GRAPHDB_DIAGRAMS_REPO   Diagram repository id (default <GRAPHDB_REPO>-diagrams)
#   FIXTURES_DIR      Directory with the .ttl fixtures (default packages/backend/fixtures)
#   GRAPHDB_FIXTURES  Space-separated fixture files to load
set -eu

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
GRAPHDB_URL=${GRAPHDB_URL:-http://localhost:7200}
GRAPHDB_REPO=${GRAPHDB_REPO:-acme}
GRAPHDB_DIAGRAMS_REPO=${GRAPHDB_DIAGRAMS_REPO:-${GRAPHDB_REPO}-diagrams}
FIXTURES_DIR=${FIXTURES_DIR:-$SCRIPT_DIR/../../packages/backend/fixtures}
GRAPHDB_FIXTURES=${GRAPHDB_FIXTURES:-schema.ttl sample-data.ttl acme-sample.ttl}
REPO_CONFIG=$SCRIPT_DIR/acme-repo.ttl

RESET=false
[ "${1:-}" = "--reset" ] && RESET=true

log() { echo "[graphdb-init] $*"; }

for repo in "$GRAPHDB_REPO" "$GRAPHDB_DIAGRAMS_REPO"; do
  case "$repo" in ''|*[!a-zA-Z0-9._-]*) log "Invalid repository id" >&2; exit 1 ;; esac
done
if [ "$GRAPHDB_REPO" = "$GRAPHDB_DIAGRAMS_REPO" ]; then
  log "Set a separate repository id for diagrams" >&2
  exit 1
fi

exists() {
  [ "$(curl -s -o /dev/null -w '%{http_code}' "$GRAPHDB_URL/rest/repositories/$1")" = "200" ]
}

create_repository() {
  log "Creating repository '$1'"
  sed "s/acme/$1/g" "$REPO_CONFIG" | curl -sf -X POST "$GRAPHDB_URL/rest/repositories" \
    -F 'config=@-;filename=repository.ttl;type=text/turtle' >/dev/null
}

log "Waiting for GraphDB at $GRAPHDB_URL ..."
i=0
until curl -sf "$GRAPHDB_URL/rest/info/version" >/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    log "GraphDB did not become ready in time" >&2
    exit 1
  fi
  sleep 2
done

# GraphDB 11 rejects all queries and writes without a license, even the Free edition.
if ! curl -sf "$GRAPHDB_URL/rest/graphdb-settings/license" | grep -q '"valid":true'; then
  log "GraphDB has no valid license. Put your (free) license at infra/graphdb/license/graphdb.license" >&2
  log "and restart GraphDB. Get one at https://www.ontotext.com/products/graphdb/" >&2
  exit 1
fi

if ! exists "$GRAPHDB_DIAGRAMS_REPO"; then
  create_repository "$GRAPHDB_DIAGRAMS_REPO"
fi

if exists "$GRAPHDB_REPO"; then
  if [ "$RESET" = false ]; then
    log "Repository '$GRAPHDB_REPO' already exists; skipping (use --reset to recreate)"
    exit 0
  fi
  log "Deleting repository '$GRAPHDB_REPO'"
  curl -sf -X DELETE "$GRAPHDB_URL/rest/repositories/$GRAPHDB_REPO" >/dev/null
fi

create_repository "$GRAPHDB_REPO"

for file in $GRAPHDB_FIXTURES; do
  log "Loading $file"
  curl -sf -X POST -H 'Content-Type: text/turtle' \
    --data-binary "@$FIXTURES_DIR/$file" \
    "$GRAPHDB_URL/repositories/$GRAPHDB_REPO/statements" >/dev/null
done

log "Done: $(curl -sf "$GRAPHDB_URL/repositories/$GRAPHDB_REPO/size") statements in '$GRAPHDB_REPO'"
