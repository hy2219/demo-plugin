import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SliceError } from './slice-stages.mjs'
import { pointSpecKitAt, readLimits, repositoryOf, scratchOf } from './slice-repo.mjs'
import { load, save, currentCycle } from './slice-state.mjs'
import { ownChangesLeft, testFilesOf } from './slice-code.mjs'

const finishedCycleNamedIn = (state, memo) =>
  state.cycles.slice(0, state.cycle).findLast((cycle) => cycle.test && new RegExp(`\\b${cycle.id}\\b`).test(memo)) ?? null

const reopenAsGuard = (state, cycle) => {
  const round = state.cycles.filter((existing) => existing.id.startsWith(`${cycle.id}-reopened-`)).length + 1
  state.cycles.push({ ...cycle, id: `${cycle.id}-reopened-${round}`, kind: 'guard', reviewedTest: undefined, startedAt: undefined })
  state.cycle = state.cycles.length - 1
  state.ac = cycle.ac
}

const readNotes = (dir) => {
  const path = join(scratchOf(dir), 'notes.json')
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []
}

export const addNote = (dir, state, kind, text) => {
  const scratch = join(repositoryOf(dir), '.scratch')
  mkdirSync(scratchOf(dir), { recursive: true })
  if (!existsSync(join(scratch, '.gitignore'))) writeFileSync(join(scratch, '.gitignore'), '/*\n!/domain/\n')
  const cycle = currentCycle(state)
  const notes = [...readNotes(dir), { at: new Date().toISOString(), stage: state.stage, cycle: cycle?.id ?? null, ac: state.ac, files: testFilesOf(cycle), kind, text }]
  writeFileSync(join(scratchOf(dir), 'notes.json'), `${JSON.stringify(notes, null, 2)}\n`)
}

export const notesFor = (dir) => {
  const state = load(dir)
  const cycle = currentCycle(state)
  const files = testFilesOf(cycle)
  const sharesFile = (note) => (note.files ?? [note.file]).some((file) => file && files.includes(file))
  return readNotes(dir).filter((note) => note.cycle !== null && ((cycle && (note.cycle === cycle.id || sharesFile(note))) || note.ac === state.ac))
}

const HANDOFF_FIELDS = ['problem:', 'ask:', 'done when:']
const FIRST_IMPLEMENTATION_STAGE = 4

const HANDOFF_TARGETS = { 1: 'spec-aligner (plan and spec)', 2: 'builder (the cycle\'s test)' }

export const handoff = (dir, to, memo, root = '.') => {
  const target = Number(to)
  const state = load(dir)
  if (state.blocked) throw new SliceError(`Blocked: ${state.blocked}`, 3)
  if (!HANDOFF_TARGETS[target]) throw new SliceError('Hand off to stage 1 (plan and spec) or stage 2 (the cycle\'s test)')
  const from = state.stage === 'done' ? 11 : Number(state.stage)
  const reopening = target === 2 && from > 7
  if (!(from > target) || (target === 2 && !reopening && !currentCycle(state))) {
    throw new SliceError(`Stage ${state.stage} cannot hand off to stage ${target}; a handoff goes back to the owner of an earlier artefact`)
  }
  const missing = HANDOFF_FIELDS.filter((field) => !memo.toLowerCase().includes(field))
  if (missing.length > 0) throw new SliceError(`A handoff memo needs ${missing.join(', ')}, so the owner can act on it alone`)
  const left = from >= FIRST_IMPLEMENTATION_STAGE ? ownChangesLeft(dir, currentCycle(state)) : []
  if (left.length > 0) {
    throw new SliceError(`Restore your own change before handing back, so the test fails for real again: ${left.join(', ')}`)
  }

  const reopened = reopening ? finishedCycleNamedIn(state, memo) : null
  if (reopening && !reopened) {
    throw new SliceError('From stage 8 on, name the finished cycle whose test is wrong (for example T005), so its owner corrects that test')
  }
  const subject = currentCycle(state)?.id ?? memo.match(/\bT\d+[a-z]?\b/)?.[0] ?? 'late'
  const key = reopened ? `cycle-${reopened.id}` : target === 2 ? `cycle-${state.cycle}` : `plan-${subject}`
  state.handoffs = state.handoffs ?? {}
  state.handoffs[key] = (state.handoffs[key] ?? 0) + 1
  addNote(dir, state, 'HANDOFF', `to ${HANDOFF_TARGETS[target]}: ${memo}`)
  state.verdicts.push({ seq: ++state.seq, stage: state.stage, ac: state.ac, value: 'HANDOFF', note: `to ${HANDOFF_TARGETS[target]}: ${memo}`, at: new Date().toISOString() })
  const limit = readLimits(root).review_rounds
  if (state.handoffs[key] > limit) {
    state.blockedHandoff = key
    state.blocked = `handed back to ${HANDOFF_TARGETS[target]} more than ${limit} times; ask a human`
    save(dir, state)
    throw new SliceError(state.blocked, 3)
  }
  if (reopened) reopenAsGuard(state, reopened)
  if (target === 2) delete currentCycle(state).reviewedTest
  if (currentCycle(state)) currentCycle(state).startedAt = undefined
  state.stage = target
  if (target === 1) pointSpecKitAt(dir)
  return save(dir, state)
}

export const unblock = (dir, answer) => {
  const state = load(dir)
  if (!state.blocked) throw new SliceError('The slice is not blocked')
  if (!answer) throw new SliceError('Record the human answer: slice unblock <dir> "<answer>"')
  state.verdicts.push({ seq: ++state.seq, stage: state.stage, ac: state.ac, value: 'HUMAN', note: answer, at: new Date().toISOString() })
  if (/^drift still found/.test(state.blocked)) state.driftRestarts = 0
  state.blocked = null
  state.reviewRounds = { 5: 0 }
  if (state.blockedHandoff) state.handoffs[state.blockedHandoff] = 0
  delete state.blockedHandoff
  return save(dir, state)
}
