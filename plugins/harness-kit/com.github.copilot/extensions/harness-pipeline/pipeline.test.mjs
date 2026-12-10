import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { CYCLE_STAGES, ORDER, STAGES } from '../../../bin/slice.mjs'
import { autoOpenRoot, configValue, engineOf, layersOf, mergeSlices, readPipeline } from './pipeline.mjs'

const repositoryWith = (slices, config = '') => {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-'))
  mkdirSync(join(root, '.harness'))
  writeFileSync(join(root, '.harness', 'config.yml'), config)
  for (const [id, state, title] of slices) {
    mkdirSync(join(root, 'specs', id), { recursive: true })
    writeFileSync(join(root, 'specs', id, '.slice-state.json'), JSON.stringify(state))
    if (title) writeFileSync(join(root, 'specs', id, 'spec.md'), `# ${title}\n`)
  }
  return root
}

const engine = { STAGES, ORDER, CYCLE_STAGES }
const noHistory = { engine, commits: () => [], prs: () => [] }

test('should mark the first unfinished slice active and count finished ones', () => {
  const root = repositoryWith([
    ['001-foundation', { stage: 'done', cycles: [{ id: 'T001' }], cycle: 1 }],
    ['002-todo', { stage: 4, cycles: [{ id: 'T001', ac: 'AC-1', kind: 'red', test: 'adds a task' }, { id: 'T002' }], cycle: 0, acs: ['AC-1'] }, 'Todo list'],
  ])
  const actual = readPipeline(root, noHistory)
  assert.equal(actual.active, '002-todo')
  assert.deepEqual(actual.totals, { slices: 2, done: 1 })
  assert.equal(actual.slices[1].title, 'Todo list')
  assert.equal(actual.slices[1].cycle.test, 'adds a task')
})

test('should place a done slice past the last stage and a fix round at its stage', () => {
  const root = repositoryWith([
    ['001-a', { stage: 'done', cycles: [] }],
    ['002-b', { stage: 3, cycles: [{ id: 'T001' }], cycle: 0, reviewRounds: { 3: 1, 5: 1 } }],
  ])
  const [done, fixing] = readPipeline(root, noHistory).slices
  assert.equal(done.position, 9)
  assert.equal(fixing.position, 1)
  assert.equal(fixing.reviewRounds, 2)
})

test("should take the lanes and each slice's lane from the slice engine, with the two tidy stages in one lane and a started slice in align", () => {
  const root = repositoryWith([
    ['001-a', { stage: 1, cycles: [] }],
    ['002-b', { stage: 3, cycles: [{ id: 'T001' }], cycle: 0 }],
    ['003-c', { stage: 7, cycles: [{ id: 'T001' }], cycle: 0 }],
  ])
  const actual = readPipeline(root, noHistory)
  assert.deepEqual(actual.lanes, ['queue', 'align', 'one-test', 'implement', 'review', 'tidy', 'slice-tidy', 'acceptance', 'drift', 'done'])
  assert.deepEqual(actual.slices.map((slice) => slice.lane), ['align', 'one-test', 'tidy'])
})

test("should ask the repository's own engine for the stages in a child process, and the plugin's when the repository's is older", async () => {
  const root = repositoryWith([])
  mkdirSync(join(root, '.harness', 'bin'))
  const own = join(root, '.harness', 'bin', 'slice.mjs')
  writeFileSync(own, "console.log(JSON.stringify({ STAGES: { 1: 'align', 2: 'check' }, ORDER: [1, 2], CYCLE_STAGES: [2] }))\n")
  assert.deepEqual((await engineOf(root)).ORDER, [1, 2])
  const older = repositoryWith([])
  mkdirSync(join(older, '.harness', 'bin'))
  writeFileSync(join(older, '.harness', 'bin', 'slice.mjs'), "process.exit(2)\n")
  assert.deepEqual((await engineOf(older)).ORDER, ORDER)
})

test('should tell how long a slice took, how often it was sent back and how often it asked a person', () => {
  const at = (minutes) => new Date(Date.UTC(2026, 11, 5, 1, minutes)).toISOString()
  const root = repositoryWith([
    ['001-a', { stage: 'done', startedAt: at(0), verdicts: [{ stage: 5, value: 'NEEDS_FIX', at: at(10) }, { stage: 1, value: 'HANDOFF', at: at(20) }, { stage: 10, value: 'HUMAN', at: at(30) }, { stage: 10, value: 'PASS', at: at(45) }] }],
    ['002-b', { stage: 4, verdicts: [{ stage: 1, value: 'PASS', at: at(50) }] }],
  ])
  const [done, running] = readPipeline(root, noHistory).slices
  assert.deepEqual([done.startedAt, done.finishedAt, done.reworks, done.humans], [at(0), at(45), 2, 1])
  assert.deepEqual([running.startedAt, running.finishedAt, running.reworks], [at(50), null, 0])
})

test('should queue a planned slice that has a spec but no state yet, and count it', () => {
  const root = repositoryWith([['001-a', { stage: 'done', cycles: [] }]])
  mkdirSync(join(root, 'specs', '002-b'))
  writeFileSync(join(root, 'specs', '002-b', 'spec.md'), '# Planned\n')
  const actual = readPipeline(root, noHistory)
  assert.deepEqual(actual.slices.map((slice) => [slice.id, slice.lane, slice.title]), [['001-a', 'done', '001-a'], ['002-b', 'queue', 'Planned']])
  assert.deepEqual(actual.totals, { slices: 2, done: 1 })
  assert.equal(actual.active, '002-b')
})

test('should skip a folder without slice state or spec', () => {
  const root = repositoryWith([['001-a', { stage: 1, cycles: [] }]])
  mkdirSync(join(root, 'specs', '000-notes'))
  assert.deepEqual(
    readPipeline(root, noHistory).slices.map((slice) => slice.id),
    ['001-a'],
  )
})

test('should read a nested config value', () => {
  const root = repositoryWith([], 'plugin: harness-kit@0.0.5\nlanguage:\n  code: en\n  docs: ko # docs\n')
  assert.equal(configValue(root, 'language.docs'), 'ko')
  assert.equal(configValue(root, 'plugin'), 'harness-kit@0.0.5')
})

test('should tell the canvas to use plain words only when the requester chose them', () => {
  const plain = repositoryWith([], 'language:\n  user: ko\n  plain: true # plain words\n')
  assert.equal(readPipeline(plain, noHistory).plain, true)
  assert.equal(readPipeline(repositoryWith([], 'language:\n  user: ko\n'), noHistory).plain, false)
})

test('should report a repository without the harness as not installed', () => {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-'))
  const actual = readPipeline(root, noHistory)
  assert.equal(actual.installed, false)
  assert.deepEqual(actual.slices, [])
  assert.equal(actual.language, null)
})

test('should name the phase before any slice from what the start left on disk', () => {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-'))
  assert.equal(readPipeline(root, noHistory).phase, 'interview')
  mkdirSync(join(root, '.scratch'))
  writeFileSync(join(root, '.scratch', 'interview.md'), 'Consent: yes\n')
  mkdirSync(join(root, '.harness', 'reference'), { recursive: true })
  assert.equal(readPipeline(root, noHistory).phase, 'study')
  writeFileSync(join(root, '.harness', 'config.yml'), 'plugin: harness-kit@0.0.5\n')
  assert.equal(readPipeline(root, noHistory).phase, 'setup')
})

const gitRepository = (files) => {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-'))
  execFileSync('git', ['init', '-q', root])
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const commitAll = (root) => {
  execFileSync('git', ['-C', root, 'add', '-A'])
  execFileSync('git', ['-C', root, '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'change'])
}

test('should mark the interview not applicable when the harness is adopted into existing code', () => {
  const root = gitRepository({ 'package.json': '{}\n' })
  commitAll(root)
  const before = readPipeline(root, noHistory)
  assert.equal(before.adopted, true)
  assert.deepEqual(before.skipped, ['interview'])
  assert.equal(before.referenceFetched, false)
  assert.equal(before.phase, 'study')
  mkdirSync(join(root, '.harness', 'reference'), { recursive: true })
  writeFileSync(join(root, '.harness', 'config.yml'), 'plugin: harness-kit@0.0.6\n')
  assert.equal(readPipeline(root, noHistory).phase, 'setup')
})

test('should keep the interview when the harness starts an empty repository', () => {
  const root = gitRepository({ 'README.md': '# app\n' })
  commitAll(root)
  mkdirSync(join(root, '.harness'))
  writeFileSync(join(root, '.harness', 'config.yml'), 'plugin: harness-kit@0.0.6\n')
  commitAll(root)
  const actual = readPipeline(root, noHistory)
  assert.equal(actual.adopted, false)
  assert.deepEqual(actual.skipped, [])
})

test('should report the harness ready once its config is committed and no slice exists yet', () => {
  const root = gitRepository({ 'package.json': '{}\n' })
  commitAll(root)
  mkdirSync(join(root, '.harness'))
  writeFileSync(join(root, '.harness', 'config.yml'), 'plugin: harness-kit@0.0.6\n')
  assert.equal(readPipeline(root, noHistory).phase, 'setup')
  commitAll(root)
  const ready = readPipeline(root, noHistory)
  assert.equal(ready.phase, 'build')
  assert.equal(ready.adopted, true)
})

test('should queue a slice that has not started, show a started one at align, and move to review once every slice is done', () => {
  const root = repositoryWith([
    ['001-a', { stage: 'done', cycles: [] }],
    ['002-b', { stage: 1, cycles: [] }],
  ])
  mkdirSync(join(root, 'specs', '003-c'))
  writeFileSync(join(root, 'specs', '003-c', 'spec.md'), '# c\n')
  const building = readPipeline(root, noHistory)
  assert.equal(building.phase, 'build')
  assert.deepEqual(building.slices.slice(1).map((slice) => [slice.queued, slice.lane]), [[false, 'align'], [true, 'queue']])
  const reviewing = readPipeline(repositoryWith([['001-a', { stage: 'done', cycles: [] }]]), { commits: () => [], prs: () => [{ state: 'OPEN' }] })
  assert.equal(reviewing.phase, 'review')
})

test('should open by itself only in a repository being started or built with the harness', () => {
  const started = mkdtempSync(join(tmpdir(), 'pipeline-'))
  mkdirSync(join(started, '.git'))
  writeFileSync(join(started, 'README.md'), '# app\n')
  assert.equal(autoOpenRoot(started), started)
  mkdirSync(join(started, '.harness', 'reference'), { recursive: true })
  mkdirSync(join(started, '.devcontainer'))
  assert.equal(autoOpenRoot(started), started)
  const relayed = mkdtempSync(join(tmpdir(), 'pipeline-'))
  mkdirSync(join(relayed, '.git'))
  mkdirSync(join(relayed, '.scratch'))
  writeFileSync(join(relayed, 'package.json'), '{}\n')
  writeFileSync(join(relayed, '.scratch', 'interview.md'), 'Consent: "yes"\n')
  assert.equal(autoOpenRoot(relayed), relayed)
  const built = repositoryWith([['001-a', { stage: 2, cycles: [] }]])
  mkdirSync(join(built, 'specs', '001-a', 'nested'), { recursive: true })
  assert.equal(autoOpenRoot(join(built, 'specs', '001-a', 'nested')), built)
  const other = mkdtempSync(join(tmpdir(), 'pipeline-'))
  mkdirSync(join(other, '.git'))
  writeFileSync(join(other, 'package.json'), '{}\n')
  assert.equal(autoOpenRoot(other), null)
  assert.equal(autoOpenRoot(mkdtempSync(join(tmpdir(), 'pipeline-'))), null)
})

test('shows the board before any engine is installed instead of failing on a missing one', () => {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-noengine-'))


  const actual = readPipeline(root, { engine: null, commits: () => [] })


  assert.deepEqual(actual.slices, [])
})

test('knows the stages from the plugin itself when the repository has no engine yet, without starting a process', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pipeline-plugin-engine-'))


  const actual = await engineOf(root)


  assert.deepEqual(actual.ORDER, ORDER)
})

test('should keep a slice finished here over an unstarted copy in another worktree, and take a worktree slice that has started', () => {
  const slice = (id, fields) => ({ id, done: false, queued: false, position: 0, ...fields })
  const here = [slice('001', { done: true, position: 8 }), slice('002', { queued: true }), slice('003', { position: 3 })]
  const inWorktrees = [slice('001', { queued: true }), slice('002', { position: 2 }), slice('003', { queued: true })]
  assert.deepEqual(
    mergeSlices(here, inWorktrees).map((s) => [s.id, s.done, s.queued, s.position]),
    [
      ['001', true, false, 8],
      ['002', false, false, 2],
      ['003', false, false, 3],
    ],
  )
})

test('puts each lane in a layer: request at the ends, cycle for the stages a task repeats, slice in between', () => {
  const actual = layersOf({ STAGES, ORDER, CYCLE_STAGES })


  assert.deepEqual(actual, { queue: 'request', align: 'slice', 'one-test': 'cycle', implement: 'cycle', review: 'cycle', tidy: 'cycle', 'slice-tidy': 'slice', acceptance: 'slice', drift: 'slice', done: 'request' })
})
