#!/usr/bin/env bash
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
whole="$(cd "$here/../.." && pwd)"
source_repository="${HARNESS_PLUGIN_SOURCE:-hy2219/demo-plugin}"
folder_in_source=plugins/harness-kit
version="$(sed -nE 's/^plugin:[[:space:]]*"?harness-kit@([^"[:space:]]+).*/\1/p' "$here/../harness-start/templates/.harness/config.yml" 2> /dev/null | head -1)"
version_of() { sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' "$1/plugin.json" 2> /dev/null | head -1; }
as_requester() { env -u GH_TOKEN -u GITHUB_TOKEN gh "$@"; }
for_codespaces() { as_requester api "user/codespaces?per_page=1" > /dev/null 2>&1; }
start_sign_in() {
  local log="${TMPDIR:-/tmp}/harness-kit-sign-in.log" code=""
  command -v gh > /dev/null 2>&1 || {
    echo "The GitHub CLI (gh) is missing here: ask the requester to install it."
    exit 1
  }
  if ! { [ -f "$log.pid" ] && kill -0 "$(cat "$log.pid")" 2> /dev/null; }; then
    nohup env -u GH_TOKEN -u GITHUB_TOKEN gh auth login -h github.com -p https -s codespace -w < /dev/null > "$log" 2>&1 &
    echo $! > "$log.pid"
  fi
  for _ in $(seq 20); do
    code="$(grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}' "$log" 2> /dev/null | head -1)"
    [ -n "$code" ] && break
    sleep 1
  done
  [ -n "$code" ] || {
    echo "gh could not start a sign-in here: $(tail -3 "$log" 2> /dev/null)"
    exit 1
  }
  echo "gh is not signed in as the requester for Codespaces yet. The sign-in is started and waits for them: tell them, in their language, to open https://github.com/login/device in a browser, enter the code $code and approve GitHub CLI. They run no command and paste no token: ask only that they say when it is done, then run this again."
  exit 2
}

found() {
  local gh_note=""
  if [ "${CODESPACES:-}" != true ]; then
    for_codespaces || start_sign_in
    gh_note=' gh is signed in as the requester: run every gh command as "env -u GH_TOKEN -u GITHUB_TOKEN gh ...", since the session token cannot use Codespaces. This session only relays, by the usage text at the top of <plugin>/bin/codespace.mjs: it asks the requester only what that text names, and decides, writes and builds nothing itself. A repository without .harness/ starts with that text'"'"'s new step.'
  fi
  printf 'harness-kit plugin: %s (<plugin> in its skills), version %s.%s%s\n' "$1" "$(version_of "$1")" "${2:-}" "$gh_note"
  exit 0
}

if [ "${1:-}" = sign-in ]; then
  for_codespaces && echo "gh is signed in as the requester, for Codespaces too." && exit 0
  start_sign_in
fi

[ -f "$whole/bin/install.mjs" ] && found "$whole"

fetched="${TMPDIR:-/tmp}/harness-kit-${version:-latest}"
plugin="$fetched/$folder_in_source"
[ -f "$plugin/bin/install.mjs" ] && found "$plugin"

command -v gh > /dev/null 2>&1 || start_sign_in
archive="$fetched.tar.gz"
fetch() { as_requester api "repos/$source_repository/tarball$1" > "$archive" 2> /dev/null; }
note=""
if [ -z "$version" ] || ! fetch "/harness-kit-v$version"; then
  fetch "" || {
    rm -f "$archive"
    for_codespaces || start_sign_in
    echo "This session carries only the skills of harness-kit, and gh, signed in as the requester, cannot read the rest in $source_repository: they need read access to it, or HARNESS_PLUGIN_SOURCE names the repository the plugin was installed from."
    exit 1
  }
  note=" It is the default branch of $source_repository: the tag harness-kit-v${version:-?} is not there."
fi
rm -rf "$fetched"
mkdir -p "$fetched"
tar -xzf "$archive" -C "$fetched" --strip-components=1 && rm -f "$archive"
[ -f "$plugin/bin/install.mjs" ] || {
  echo "$source_repository has no $folder_in_source/bin/install.mjs: set HARNESS_PLUGIN_SOURCE to the repository the plugin was installed from."
  exit 1
}
found "$plugin" "$note"
