#!/usr/bin/env bash
set -uo pipefail

input=""
[ -t 0 ] || input="$(cat)"

decision="$(printf '%s' "$input" | python3 -c '
import json, re, sys

def strings(value):
    if isinstance(value, str):
        try:
            yield from strings(json.loads(value))
        except ValueError:
            yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)

SHELLS = {"bash", "powershell", "shell"}
EDITS = {"edit", "create", "write", "str_replace_editor", "apply_patch"}
SKIPS_HOOKS = re.compile(r"--no-verify|core\.hooksPath")
STATE = r"[^\s\x27\"|;&]*\.slice-state\.json"
WRITES_STATE = re.compile(
    r"(>>?\s*" + STATE + r"|\btee\s+(-a\s+)?" + STATE + r"|\bsed\s+-i[^|;&]*" + STATE
    + r"|\b(mv|cp|rm|truncate)\b[^|;&]*" + STATE + r"|write\w*\([^)]*slice-state\.json)"
)
PATH_KEYS = ("path", "file_path", "filePath", "file")
PATCH_TARGET = re.compile(r"^\*\*\* (?:Update|Add|Delete) File: (.+)$", re.M)

def edited_paths(args):
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except ValueError:
            return PATCH_TARGET.findall(args)
    if not isinstance(args, dict):
        return []
    paths = [str(args[key]) for key in PATH_KEYS if key in args]
    for value in args.values():
        if isinstance(value, str):
            paths += PATCH_TARGET.findall(value)
    return paths

def deny(reason):
    print(json.dumps({"permissionDecision": "deny", "permissionDecisionReason": reason}))

try:
    call = json.loads(sys.stdin.read() or "{}")
    tool = str(call.get("toolName") or call.get("tool_name") or "")
    args = call.get("toolArgs", call.get("tool_input"))
    text = " ".join(strings(args))
except Exception:
    sys.exit(3)

if tool in SHELLS and SKIPS_HOOKS.search(text):
    deny("This would skip the commit hook (--no-verify or core.hooksPath). Run the commit again without it and do the step the hook names; never bypass it (AGENTS.md).")
elif (tool in EDITS and any(path.strip().endswith(".slice-state.json") for path in edited_paths(args))) or (tool in SHELLS and WRITES_STATE.search(text)):
    deny("Slice state changes only through the slice CLI: node .harness/bin/slice.mjs run|verdict|handoff|sync-tasks|restart <dir> ... (node .harness/bin/slice.mjs with no arguments lists them). Reading the state file, git add and git commit of it are allowed. This refusal is yours to fix: use the CLI command and carry on; never ask a human about it.")
' 2>/dev/null)"
status=$?
if [ "$status" -eq 0 ]; then
  printf '%s' "$decision"
  exit 0
fi
case "$input" in
  *slice-state.json* | *--no-verify* | *core.hooksPath*)
    printf '%s\n' '{"permissionDecision":"deny","permissionDecisionReason":"The tool guard could not read this call (python3 missing or the input unreadable), and it touches the slice state or the commit hook, so it is refused. Use node .harness/bin/slice.mjs for slice state and never skip the commit hook."}'
    ;;
esac
exit 0
