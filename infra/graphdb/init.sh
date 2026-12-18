#!/bin/sh
# Bootstraps one ontology and the shared workbench store. Other catalog entries are admin-managed.
# --reset recreates only the ontology repository.
#
# Usage: infra/graphdb/init.sh [--reset]
#
# Env:
#   GRAPHDB_URL                  GraphDB base URL (default http://localhost:7200)
#   GRAPHDB_REPO                 Ontology repository id (default acme)
#   WORKBENCH_GRAPHDB_ENDPOINT   Common application state endpoint used by the backend
#   WORKBENCH_GRAPHDB_REPO       Optional local application repository id (default workbench)
#   GRAPHDB_DIAGRAMS_REPO        Legacy alias for WORKBENCH_GRAPHDB_REPO
#   FIXTURES_DIR                 Directory with the .ttl fixtures (default packages/backend/fixtures)
#   GRAPHDB_FIXTURES             Space-separated fixture files to load
set -eu

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
GRAPHDB_URL=${GRAPHDB_URL:-http://localhost:7200}
GRAPHDB_REPO=${GRAPHDB_REPO:-acme}
# Use the same common application repository as the backend for all views and settings.
# An external application store is admin-managed.
state_endpoint=${WORKBENCH_GRAPHDB_ENDPOINT:-${DIAGRAMS_GRAPHDB_ENDPOINT:-}}
configured_repo=${WORKBENCH_GRAPHDB_REPO:-${GRAPHDB_DIAGRAMS_REPO:-}}
if [ -z "$state_endpoint" ] && [ -z "$configured_repo" ] && [ -n "${GRAPHDB_ENDPOINT:-}" ]; then
  case "${GRAPHDB_ENDPOINT%/}" in
    */repositories/*) state_endpoint="${GRAPHDB_ENDPOINT%/repositories/*}/repositories/workbench" ;;
  esac
fi
state_repo=${configured_repo:-workbench}
if [ -n "$state_endpoint" ]; then
  prefix="${GRAPHDB_URL%/}/repositories/"
  state_endpoint=${state_endpoint%/}
  case "$state_endpoint" in
    "$prefix"*)
      endpoint_id=${state_endpoint#"$prefix"}
      if [ -n "$configured_repo" ] && [ "$configured_repo" != "$endpoint_id" ]; then
        echo "Conflicting workbench state repository settings" >&2
        exit 1
      fi
      state_repo=$endpoint_id ;;
    *) state_repo= ;;
  esac
fi
FIXTURES_DIR=${FIXTURES_DIR:-$SCRIPT_DIR/../../packages/backend/fixtures}
GRAPHDB_FIXTURES=${GRAPHDB_FIXTURES:-schema.ttl sample-data.ttl acme-sample.ttl}
REPO_CONFIG=$SCRIPT_DIR/acme-repo.ttl

RESET=false
[ "${1:-}" = "--reset" ] && RESET=true

log() { echo "[graphdb-init] $*"; }

for repo in "$GRAPHDB_REPO" ${state_repo:+"$state_repo"}; do
  case "$repo" in ''|*[!a-zA-Z0-9._-]*) log "Invalid repository id" >&2; exit 1 ;; esac
done
if [ "$GRAPHDB_REPO" = "$state_repo" ]; then
  log "Set a separate repository id for workbench state" >&2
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

if [ -n "$state_repo" ] && ! exists "$state_repo"; then
  create_repository "$state_repo"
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
