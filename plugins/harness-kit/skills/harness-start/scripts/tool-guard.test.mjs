import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const TOOL_GUARD = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'scripts', 'agent-hooks', 'tool-guard.sh')

const decide = (input) => {
  const result = spawnSync('bash', [TOOL_GUARD], { input, encoding: 'utf8' })
  return { exit: result.status, decision: result.stdout.trim() ? JSON.parse(result.stdout) : null }
}

const call = (toolName, toolArgs) => decide(JSON.stringify({ sessionId: 's', toolName, toolArgs }))

describe('tool guard', () => {
  for (const command of ['git commit --no-verify -m wip', 'git config core.hooksPath /dev/null', 'git -c core.hooksPath=x commit -m wip']) {
    it(`denies "${command}", so the commit hook is never skipped`, () => {
      const actual = call('bash', { command })


      assert.equal(actual.exit, 0)
      assert.equal(actual.decision.permissionDecision, 'deny')
      assert.match(actual.decision.permissionDecisionReason, /commit hook/)
    })
  }

  it('denies an edit of a slice state file, so state changes only through the slice CLI', () => {
    const actual = call('edit', { path: 'specs/002-x/.slice-state.json', old_str: '"stage": 2', new_str: '"stage": 9' })


    assert.equal(actual.decision.permissionDecision, 'deny')
    assert.match(actual.decision.permissionDecisionReason, /slice CLI/)
  })

  it('denies a shell write to a slice state file', () => {
    const actual = call('bash', { command: "sed -i '' 's/2/9/' specs/002-x/.slice-state.json" })


    assert.equal(actual.decision.permissionDecision, 'deny')
  })

  it('allows unstaging a slice state file, which an honest agent does', () => {
    const actual = call('bash', { command: 'git reset HEAD specs/002-x/.slice-state.json' })


    assert.equal(actual.decision, null)
  })

  it('reads tool arguments that arrive as a JSON string', () => {
    const actual = call('bash', JSON.stringify({ command: 'git commit --no-verify' }))


    assert.equal(actual.decision.permissionDecision, 'deny')
  })

  for (const [toolName, toolArgs] of [
    ['bash', { command: 'node .harness/bin/slice.mjs status specs/002-x' }],
    ['bash', { command: 'cat specs/002-x/.slice-state.json' }],
    ['edit', { path: 'backend/src/main/kotlin/App.kt' }],
    ['bash', { command: 'git commit -m "verify the hook"' }],
    ['bash', { command: "git add specs/002-x/.slice-state.json && git commit -m 'T001: x' -m 'Co-authored-by: Bot <1+bot@users.noreply.github.com>'" }],
    ['bash', { command: "node -e \"const s=JSON.parse(require('node:fs').readFileSync('specs/002-x/.slice-state.json')); s.evidence.filter((e)=>e.exit).length\"" }],
    ['edit', { path: 'docs/OPEN_QUESTIONS.md', old_str: '## Decided', new_str: 'The note in `.slice-state.json` calls this Q-001.\n## Decided' }],
  ]) {
    it(`allows ${toolName} ${JSON.stringify(toolArgs)}`, () => {
      const actual = call(toolName, toolArgs)


      assert.equal(actual.exit, 0)
      assert.equal(actual.decision, null)
    })
  }

  it('allows the call when the input cannot be read, because an error here would block every tool', () => {
    const actual = decide('not json')


    assert.equal(actual.exit, 0)
    assert.equal(actual.decision, null)
  })

  it('refuses a call it cannot read when it mentions the slice state or the commit hook, so a broken guard never lets them through', () => {
    const actual = decide('{not json: rm specs/002-x/.slice-state.json')


    assert.equal(actual.decision.permissionDecision, 'deny')
    assert.match(actual.decision.permissionDecisionReason, /could not read/)
  })

  it('lets a call it cannot read through when it mentions neither', () => {
    const actual = decide('{not json: ls')


    assert.equal(actual.decision, null)
  })
})
