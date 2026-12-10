#!/usr/bin/env bash
set -uo pipefail

tools="${HARNESS_TOOLS:-${XDG_CACHE_HOME:-$HOME/.cache}/harness-tools}"
toolchain=.harness/toolchain.yml
# shellcheck disable=SC1091 # written by bootstrap-tools.sh, absent until the first bootstrap
[ -f "$tools/env.sh" ] && source "$tools/env.sh"

[ -f .harness/config.yml ] && [ -d .githooks ] && git rev-parse --git-dir > /dev/null 2>&1 && git config core.hooksPath .githooks

plugin_root="$(cd "$(dirname "$0")/../.." && pwd)"

json_text() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/ /g' | awk 'BEGIN { ORS = "" } NR > 1 { print "\\n" } { print }'; }
bundled_gh() {
  local caches
  for caches in "$HOME/Library/Caches" "${XDG_CACHE_HOME:-$HOME/.cache}"; do
    ls -d "$caches"/copilot-desktop-gh-*/gh 2> /dev/null
  done | sed -E 's|.*copilot-desktop-gh-([0-9.]+)/gh$|\1 &|' | sort -V | tail -1 | cut -d' ' -f2-
}
if [ "${CODESPACES:-}" != true ] && [ "${GITHUB_ACTIONS:-}" != true ]; then
  gh_path="$(command -v gh 2> /dev/null || bundled_gh)"
  if [ -n "$gh_path" ]; then
    gh_note="gh: $gh_path, run with GH_TOKEN and GITHUB_TOKEN unset (unset GH_TOKEN GITHUB_TOKEN first; the session token lacks the codespace scope)."
  else
    gh_note="gh: none found; ask the requester to install the GitHub CLI."
  fi
  installed="$(sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' "$plugin_root/plugin.json" 2> /dev/null | head -1)"
  pinned="$(sed -nE 's/^plugin:[[:space:]]*"?harness-kit@([^"[:space:]]+).*/\1/p' .harness/config.yml 2> /dev/null | head -1)"
  behind=""
  [ -n "$installed" ] && [ -n "$pinned" ] && [ "$installed" != "$pinned" ] && behind=" This repository is set up for harness-kit $pinned, but $installed is installed: the Codespace run updates it (harness-start update)."
  printf '{"additionalContext":"%s"}\n' "$(json_text "harness-kit plugin: $plugin_root (<plugin> in its skills). This machine builds nothing and needs no node: the interview, every decision, build, test and run happen in the repository's Codespace and CI, relayed with gh commands only (harness-loop §0). $gh_note When gh is not signed in as the requester, start it yourself with bash $plugin_root/skills/harness-loop/plugin.sh sign-in and give them the code it prints; they approve it in a browser and never run a command or paste a token.$behind")"
  exit 0
fi
config_reader="$plugin_root/bin/config.mjs"
read_yaml() { command -v node > /dev/null 2>&1 && [ -f "$config_reader" ] && node "$config_reader" "$@" 2> /dev/null; }
installed="$(command -v node > /dev/null 2>&1 && node -p 'require(process.argv[1]).version' "${PLUGIN_ROOT:-.}/plugin.json" 2> /dev/null)"
pinned="$(read_yaml plugin)"
pinned="${pinned#harness-kit@}"
behind=""
if [ -n "$installed" ] && [ -n "$pinned" ] && [ "$installed" != "$pinned" ]; then
  behind=" This repository is set up for harness-kit $pinned, but $installed is installed: run skill harness-start (update) and apply every Migration in the plugin's CHANGELOG.md after $pinned before other work."
fi

say() {
  printf 'harness-kit plugin: %s (<plugin> in its skills). %s' "$plugin_root" "$1" | node -e 'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)).on("end", () => console.log(JSON.stringify({ additionalContext: text })))' 2> /dev/null ||
    printf '{"additionalContext":"harness-kit: node is missing; install node, then start a new session"}\n'
  exit 0
}

[ -f "$toolchain" ] || say "harness toolchain: this repository has no $toolchain yet.$behind"

missing=()
command -v node > /dev/null 2>&1 || missing+=("node")
listed="$(read_yaml commands "$toolchain")"
for entry in $listed; do
  command="${entry%@*}"
  folder=""
  [ "$entry" != "$command" ] && folder="${entry#*@}"
  [ -n "$folder" ] && [ ! -d "$folder" ] && continue
  command -v "$command" > /dev/null 2>&1 || missing+=("$command")
done
python3 -c 'import yaml' > /dev/null 2>&1 || missing+=("PyYAML")
docker_note=""
if [ "$(read_yaml docker "$toolchain")" = true ] && ! command -v docker > /dev/null 2>&1; then
  docker_note=" Docker is missing too: it cannot be bootstrapped, so say which checks did not run."
fi

[ ${#missing[@]} -eq 0 ] && [ -z "$docker_note" ] && say "harness toolchain: all tools present.$behind"

say "harness toolchain: missing ${missing[*]:-nothing}.${docker_note}${behind}
Prepare it yourself before any check, session-only and without sudo (never change shared system or home settings):
  export HARNESS_TOOLS=$tools
  bash .harness/bin/bootstrap-tools.sh
  source \"\$HARNESS_TOOLS/env.sh\"   (again in every new shell)
It installs the versions in $toolchain with verified checksums, spec-kit included (harness-loop §1).
Ask the user only if the bootstrap itself fails, with its error."
