#!/usr/bin/env bash
set -uo pipefail

max_attempts="${HARNESS_GATE_MAX_BLOCKS:-3}"
max_stops="${HARNESS_GATE_MAX_STOPS:-20}"
state_file="$(git rev-parse --git-path harness-gate-blocks 2>/dev/null || echo /tmp/harness-gate-blocks)"

input=""
[ -t 0 ] || input="$(cat)"
session="$(printf '%s' "$input" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("sessionId", ""))' 2>/dev/null || true)"
session="${session:--}"

slice_engine_expects_failing_test() {
  [ -f .harness/bin/slice.mjs ] || return 1
  node --input-type=module -e '
    const { failingTestExpected } = await import(`${process.cwd()}/.harness/bin/slice.mjs`)
    process.exit(failingTestExpected?.(".") ? 0 : 1)
  ' 2>/dev/null
}

slice_engine_waits_for_human() {
  [ -f .harness/bin/slice.mjs ] || return 1
  node --input-type=module -e '
    const { waitingForHuman } = await import(`${process.cwd()}/.harness/bin/slice.mjs`)
    process.exit(waitingForHuman?.(".") ? 0 : 1)
  ' 2>/dev/null
}

hash_of() { { shasum 2>/dev/null || sha1sum; } | cut -c1-16; }
green_file="$(git rev-parse --git-path harness-gate-green 2>/dev/null || echo /tmp/harness-gate-green)"
checked="$( { git rev-parse HEAD 2>/dev/null; git diff HEAD -- . ':(exclude,glob)**/.slice-state.json' 2>/dev/null; git ls-files --others --exclude-standard -z -- . ':(exclude,glob)**/.slice-state.json' 2>/dev/null | xargs -0 git hash-object 2>/dev/null; } | hash_of)"

fast_check() {
  if [ -f scripts/agent-hooks/quick-check.sh ]; then
    bash scripts/agent-hooks/quick-check.sh
  else
    bash -c "$(node .harness/bin/config.mjs commands.fast_check 2>/dev/null)"
  fi
}

quick_check() {
  [ -f "$green_file" ] && [ "$(cat "$green_file")" = "$checked" ] && return 0
  fast_check && echo "$checked" > "$green_file"
}

slice_checks() {
  [ ! -f .harness/bin/slice.mjs ] || { node .harness/bin/slice.mjs check --all && node .harness/bin/slice.mjs guard; }
}

if slice_engine_waits_for_human; then
  rm -f "$state_file"
  exit 0
elif slice_engine_expects_failing_test; then
  output="$(slice_checks 2>&1)" && { rm -f "$state_file"; exit 0; }
else
  output="$( { quick_check && slice_checks; } 2>&1)" && { rm -f "$state_file"; exit 0; }
fi

last_lines="$(printf '%s\n' "$output" | tail -n 30)"
failure="$(printf '%s\n' "$last_lines" | sed -E 's/[0-9]+//g' | hash_of)"
tree="$( { git diff HEAD 2>/dev/null; git ls-files --others --exclude-standard -z | xargs -0 head -c 65536 2>/dev/null; } | hash_of)"

saved_session="-" saved_failure="" saved_tree="" attempts=0 stops=0 asked=0
[ -f "$state_file" ] && read -r saved_session saved_failure saved_tree attempts stops asked < "$state_file"
if [ "$saved_session" != "$session" ]; then
  saved_failure="" saved_tree="" attempts=0 stops=0 asked=0
fi
stops=$((${stops:-0} + 1))
if [ "$failure" != "$saved_failure" ]; then
  attempts=0 asked=0
elif [ "$tree" != "$saved_tree" ]; then
  attempts=$((${attempts:-0} + 1))
fi

save() { echo "$session $failure $tree $attempts $stops $asked" > "$state_file"; }

if [ "${asked:-0}" = 1 ] || [ "$stops" -gt "$max_stops" ]; then
  save
  exit 0
fi

if [ "$attempts" -ge "$max_attempts" ]; then
  asked=1
  reason="The same check still fails after $attempts changes. This failure is yours to fix, not a reason to stop: try another approach first (read the whole error, rerun the one failing check).
If you still cannot fix it, tell the requester what fails and why in the harness-loop §5 form, with \"fix it and carry on\" as the first, recommended option, and carry on with the task after the answer. Last lines:
$last_lines"
else
  reason="Fast checks failed. Fix the code (never the checks), then carry on with the task. If a stage agent is still working on it, wait for its result. Last lines:
$last_lines"
fi
save
printf '{"decision":"block","reason":%s}\n' "$(printf '%s' "$reason" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))' 2>/dev/null || echo '"Fast checks failed. Run just quick-check."')"
