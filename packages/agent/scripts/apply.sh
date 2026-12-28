#!/usr/bin/env bash
# Phase 2: select the isolated agent profile and run explicit registration.
# Use --dry-run first. The underlying command requires consent for any write.
# The wrapper NEVER supplies --yes, funds an account, or treats registration
# as proof of role membership.
set -euo pipefail
PACKAGE_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$PACKAGE_ROOT/scripts/apply-profile.cjs" "$@"
