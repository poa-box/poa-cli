#!/usr/bin/env bash
# Phase 1: create a new isolated private local profile. This never funds a
# wallet, pins public metadata, signs or broadcasts. Build the repo explicitly
# first; no global links, hidden package installation or network side effects.
set -euo pipefail
PACKAGE_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO_ROOT="$(cd "$PACKAGE_ROOT/../.." && pwd)"
if [[ ! -f "$REPO_ROOT/dist/index.js" || ! -f "$PACKAGE_ROOT/dist/index.js" ]]; then
  echo "Build the CLI and agent first (repo root: yarn install && yarn build; then yarn --cwd packages/agent install && yarn --cwd packages/agent build)." >&2
  exit 1
fi
exec node "$REPO_ROOT/dist/index.js" agent init "$@"
