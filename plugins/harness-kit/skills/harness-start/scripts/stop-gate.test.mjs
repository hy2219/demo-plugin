import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, it } from 'node:test'

const STOP_GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'scripts', 'agent-hooks', 'stop-gate.sh')

const failWith = (root, message, exitCode = 1) => {
  writeFileSync(join(root, 'scripts', 'agent-hooks', 'quick-check.sh'), `#!/usr/bin/env bash\necho "${message}"\nexit ${exitCode}\n`)
  chmodSync(join(root, 'scripts', 'agent-hooks', 'quick-check.sh'), 0o755)
}

const repositoryWithChecks = (exitCode) => {
  const root = mkdtempSync(join(tmpdir(), 'stop-gate-'))
  spawnSync('git', ['init', '--quiet'], { cwd: root })
  mkdirSync(join(root, 'scripts', 'agent-hooks'), { recursive: true })
  copyFileSync(STOP_GATE, join(root, 'scripts', 'agent-hooks', 'stop-gate.sh'))
  failWith(root, 'lint: 1 error', exitCode)
  return root
}

const editCode = (root, content) => writeFileSync(join(root, 'work.txt'), content)

const engineSays = (root, failingTestExpected) => {
  mkdirSync(join(root, '.harness', 'bin'), { recursive: true })
  writeFileSync(join(root, '.harness', 'bin', 'slice.mjs'), `export const failingTestExpected = () => ${failingTestExpected}\n`)
}

const engineWaitsForHuman = (root) => {
  mkdirSync(join(root, '.harness', 'bin'), { recursive: true })
  writeFileSync(join(root, '.harness', 'bin', 'slice.mjs'), 'export const waitingForHuman = () => true\nexport const failingTestExpected = () => false\n')
}

const stop = (root, sessionId, env = {}) => {
  const result = spawnSync('bash', ['scripts/agent-hooks/stop-gate.sh'], {
    cwd: root,
    input: JSON.stringify({ sessionId, stopReason: 'end_turn' }),
    encoding: 'utf8',
    env: { ...process.env, HARNESS_GATE_MAX_BLOCKS: '2', ...env },
  })
  return result.stdout.trim() ? JSON.parse(result.stdout) : { decision: 'allow' }
}

const stopAfterEachChange = (root, sessionId, times) => {
  for (let attempt = 0; attempt < times; attempt++) {
    editCode(root, `attempt ${attempt}`)
    stop(root, sessionId)
  }
}

const countingChecks = (root) => {
  writeFileSync(join(root, 'scripts', 'agent-hooks', 'quick-check.sh'), '#!/usr/bin/env bash\necho run >> .git/quick-check-runs\n')
  return () => readFileSync(join(root, '.git', 'quick-check-runs'), 'utf8').trim().split('\n').length
}

describe('stop gate', () => {
  let root

  beforeEach(() => {
    root = repositoryWithChecks(1)
  })

  it('lets the agent stop while a blocked slice waits for a human, so a check failure is never taken as their answer', () => {
    engineWaitsForHuman(root)


    const actual = stop(root, 'session-a')


    assert.equal(actual.decision, 'allow')
  })

  it('sends the agent back while the fast checks fail', () => {
    const actual = stop(root, 'session-a')


    assert.equal(actual.decision, 'block')
    assert.match(actual.reason, /Fix the code \(never the checks\)/)
  })

  it('runs commands.fast_check when the repository has no stack pack script, so a repository that follows its own code is still checked', () => {
    const passing = repositoryWithChecks(0)
    const failing = repositoryWithChecks(0)
    for (const [repository, command] of [[passing, 'true'], [failing, 'echo "types: 2 errors"; exit 1']]) {
      rmSync(join(repository, 'scripts', 'agent-hooks', 'quick-check.sh'))
      mkdirSync(join(repository, '.harness', 'bin'), { recursive: true })
      writeFileSync(join(repository, '.harness', 'bin', 'config.mjs'), `console.log(${JSON.stringify(command)})\n`)
    }


    const actual = [stop(passing, 'session-a'), stop(failing, 'session-a')]


    assert.equal(actual[0].decision, 'allow')
    assert.equal(actual[1].decision, 'block')
    assert.match(actual[1].reason, /types: 2 errors/)
  })

  it('tells the agent to carry on with its task after the fix, never to stop again', () => {
    const actual = stop(root, 'session-a')


    assert.match(actual.reason, /then carry on with the task/)
    assert.doesNotMatch(actual.reason, /stop again/)
  })

  it('never asks the requester while the code has not changed, so waiting on a stage agent is not counted as a failed fix', () => {
    for (let attempt = 0; attempt < 6; attempt++) stop(root, 'session-a')


    const actual = stop(root, 'session-a')


    assert.equal(actual.decision, 'block')
    assert.match(actual.reason, /wait for its result/)
    assert.doesNotMatch(actual.reason, /requester/)
  })

  it('starts counting again when the failure changes, so progress on a new error is never a reason to ask', () => {
    stopAfterEachChange(root, 'session-a', 2)
    failWith(root, 'type: 1 error')
    editCode(root, 'fixed lint')


    const actual = stop(root, 'session-a')


    assert.equal(actual.decision, 'block')
    assert.doesNotMatch(actual.reason, /requester/)
  })

  it('ignores numbers such as durations when it compares failures', () => {
    stopAfterEachChange(root, 'session-a', 2)
    failWith(root, 'lint: 1 error in 812ms')
    editCode(root, 'third change')


    const actual = stop(root, 'session-a')


    assert.doesNotMatch(actual.reason, /requester/)
  })

  it('after the same failure survives the limit of changes, asks the requester with fixing and carrying on as the recommended option', () => {
    stopAfterEachChange(root, 'session-a', 2)
    editCode(root, 'third change')


    const actual = stop(root, 'session-a')


    assert.equal(actual.decision, 'block')
    assert.match(actual.reason, /yours to fix, not a reason to stop/)
    assert.match(actual.reason, /"fix it and carry on" as the first, recommended option/)
    assert.match(actual.reason, /lint: 1 error/)
  })

  it('lets the agent stop once it was told to ask, so the session cannot loop forever', () => {
    stopAfterEachChange(root, 'session-a', 3)
    editCode(root, 'after asking')


    const actual = stop(root, 'session-a')


    assert.equal(actual.decision, 'allow')
  })

  it('lets the agent stop after the stop limit even without changes, so an idle session cannot loop forever', () => {
    for (let attempt = 0; attempt < 3; attempt++) stop(root, 'session-a', { HARNESS_GATE_MAX_STOPS: '3' })


    const actual = stop(root, 'session-a', { HARNESS_GATE_MAX_STOPS: '3' })


    assert.equal(actual.decision, 'allow')
  })

  it('starts counting again in a new session, so one stuck session never turns the gate off for later ones', () => {
    stopAfterEachChange(root, 'session-a', 4)


    const actual = stop(root, 'session-b')


    assert.equal(actual.decision, 'block')
    assert.match(actual.reason, /Fix the code \(never the checks\)/)
  })

  it('lets the agent stop when the fast checks pass', () => {
    const green = repositoryWithChecks(0)


    const actual = stop(green, 'session-a')


    assert.equal(actual.decision, 'allow')
  })

  it('skips the fast checks while the slice engine says a cycle test is meant to fail', () => {
    engineSays(root, true)


    const actual = stop(root, 'session-a')


    assert.equal(actual.decision, 'allow')
  })

  it('runs the fast checks when the slice engine expects passing tests', () => {
    engineSays(root, false)


    const actual = stop(root, 'session-a')


    assert.equal(actual.decision, 'block')
  })
  it('runs the fast check once for a tree it already found green, and again after a change', () => {
    const runs = countingChecks(root)

    stop(root, 'session-a')
    stop(root, 'session-a')
    const unchanged = runs()
    editCode(root, 'changed')
    stop(root, 'session-a')

    assert.equal(unchanged, 1)
    assert.equal(runs(), 2)
  })

  it('does not count a slice state change as a change to check again', () => {
    const runs = countingChecks(root)
    mkdirSync(join(root, 'specs', '001-a'), { recursive: true })

    stop(root, 'session-a')
    writeFileSync(join(root, 'specs', '001-a', '.slice-state.json'), '{}')
    stop(root, 'session-a')

    assert.equal(runs(), 1)
  })

  it('checks a failing tree again every time', () => {
    stop(root, 'session-a')

    const actual = stop(root, 'session-a')

    assert.equal(actual.decision, 'block')
  })
})
