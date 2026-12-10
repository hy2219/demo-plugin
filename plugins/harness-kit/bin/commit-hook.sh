#!/usr/bin/env bash
set -euo pipefail

fail() {
  echo "commit-hook: $*" >&2
  exit 1
}

enable() {
  [ -d .githooks ] || fail ".githooks/ is missing. Install the harness first (skill harness-start), then run it again."
  git rev-parse --git-dir > /dev/null 2>&1 || fail "not a git repository"
  git config core.hooksPath .githooks
}

check() {
  [ "$(git config --get core.hooksPath 2>/dev/null)" = .githooks ] || fail "the commit hook is not enabled. Run: bash .harness/bin/commit-hook.sh"
  [ -x .githooks/pre-commit ] || fail ".githooks/pre-commit is missing or not executable"
  echo "✓ commit hook enabled: .githooks/pre-commit runs slice guard on every commit"
}

case "${1:-}" in
  "") enable; check ;;
  --check) check ;;
  *) echo "usage: commit-hook.sh [--check]" >&2; exit 2 ;;
esac
