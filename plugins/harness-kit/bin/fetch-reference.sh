#!/usr/bin/env bash
set -euo pipefail

optional=false
if [ "${1:-}" = "--optional" ]; then
  optional=true
  shift
fi

here="$(cd "$(dirname "$0")" && pwd)"
read_config() { node "$here/config.mjs" "$@"; }

repo="${1:-$(read_config reference.repo)}"
ref="${2:-$(read_config reference.ref)}"
dest=".harness/reference"
if [ "$repo" = self ]; then
  echo "reference: this repository follows its own code, so there is nothing to fetch"
  exit 0
fi
: "${repo:?reference repo missing: pass it (owner/name) or set reference.repo in .harness/config.yml}"

remote_url="https://github.com/$repo.git"
with_token() {
  local token="$1"
  shift
  if [ -z "$token" ]; then
    GIT_TERMINAL_PROMPT=0 "$@"
    return
  fi
  GIT_TERMINAL_PROMPT=0 GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="http.https://github.com/.extraheader" \
    GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$token" | base64 | tr -d '\n')" "$@"
}
newest_release_tag() {
  with_token "${HARNESS_REFERENCE_TOKEN:-${GITHUB_TOKEN:-}}" git ls-remote --tags --refs "$remote_url" 'v*' \
    | sed -nE 's|.*refs/tags/(v[0-9]+\.[0-9]+\.[0-9]+)$|\1|p' | sort -V | tail -1
}
if [ -z "$ref" ] || [ "$ref" = latest ]; then
  ref="$(newest_release_tag || true)"
  [ -n "$ref" ] || { echo "reference $repo has no release tag v<major>.<minor>.<patch>; pass a tag" >&2; exit 1; }
  echo "reference $repo: newest release $ref"
fi

list_files() { (cd "$dest" && find . -type f ! -name FILES ! -name FILES.tmp ! -name .harness-ref | sed 's|^\./||' | LC_ALL=C sort) > "$dest/FILES.tmp" && mv "$dest/FILES.tmp" "$dest/FILES"; }

as_reference_only() {
  local file
  find "$dest" -type f \( -name AGENTS.md -o -name copilot-instructions.md -o -name '*.instructions.md' \) | while IFS= read -r file; do
    mv "$file" "${file%.md}.reference.md"
  done
}

if [ -f "$dest/.harness-ref" ] && [ "$(cat "$dest/.harness-ref")" = "$repo@$ref" ]; then
  as_reference_only
  list_files
  echo "reference $repo@$ref already present in $dest"
  exit 0
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
clone_with() { with_token "$1" git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$ref" "$remote_url" "$tmp/ref"; }
clone_reference() {
  if [ -n "${HARNESS_REFERENCE_FROM:-}" ]; then
    [ -d "$HARNESS_REFERENCE_FROM" ] && cp -R "$HARNESS_REFERENCE_FROM" "$tmp/ref"
  elif [ -n "${HARNESS_REFERENCE_TOKEN:-}" ]; then
    clone_with "$HARNESS_REFERENCE_TOKEN"
  elif command -v gh > /dev/null && gh auth status > /dev/null 2>&1 && gh repo clone "$repo" "$tmp/ref" -- --quiet --depth 1 --branch "$ref"; then
    :
  else
    rm -rf "$tmp/ref"
    clone_with "${GITHUB_TOKEN:-}"
  fi
}

if ! clone_reference; then
  if [ "$optional" = true ]; then
    echo "::warning::reference $repo@$ref not fetched; builds and tests do not need it, and agents fetch it in their session"
    exit 0
  fi
  echo "reference $repo@$ref not fetched: for a private reference set HARNESS_REFERENCE_TOKEN (read-only), or sign in with gh" >&2
  exit 1
fi

if ! problem="$(node "$here/reference-contract.mjs" "$tmp/ref" 2>&1)"; then
  message="$repo@$ref is not a harness reference: ${problem#"$tmp/ref/"}"
  [ "$optional" = true ] && { echo "::warning::$message"; exit 0; }
  echo "$message" >&2
  exit 1
fi

mkdir -p .harness
rm -rf "${dest:?}"
mv "$tmp/ref" "$dest"
rm -rf "${dest:?}/.git"
as_reference_only
list_files
echo "$repo@$ref" > "$dest/.harness-ref"
if ! grep -qxF ".harness/reference/" .gitignore 2> /dev/null; then
  [ -s .gitignore ] && [ -n "$(tail -c 1 .gitignore)" ] && echo >> .gitignore
  echo ".harness/reference/" >> .gitignore
fi
echo "✓ reference $repo@$ref → $dest"
