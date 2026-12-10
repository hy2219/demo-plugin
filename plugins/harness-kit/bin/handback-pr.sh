#!/usr/bin/env bash
handback=.scratch/handback.md
[ -f "$handback" ] || exit 0
[ "${1:-}" = always ] || grep -qE 'Q-[0-9]+' "$handback" || exit 0
gh pr view --json number > /dev/null 2>&1 || exit 0
gh label create harness:question --color D93F0B --description "The harness run waits for the requester's answer" --force > /dev/null
gh pr comment --body-file "$handback" > /dev/null
gh pr edit --add-label harness:question > /dev/null
true
