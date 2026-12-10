import { existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ORDER, VERDICTS, FIX_STAGE_FOR_REVIEW, SliceError } from './slice-stages.mjs'
import { headerList, pointSpecKitAt, readLimits, readConfigValue, readFastCheck, repositoryOf, languageOf, scratchOf, cycleTestCommands } from './slice-repo.mjs'
import { statePath, load, headCommit, save, currentCycle, isGuard, finishedAcs, testsOf, testLabel } from './slice-state.mjs'
import { operatorChecked, touchesUi, acsOf, stageWorkProblem, taskGroupProblems, uncoveredAcProblems, cyclesOf, journeysOf, SHARED_CONSENT, ANY_CONSENT, briefText, consentGiven, sharedConsentProblem, choiceProblems, investProblems, planProblems, testCommandProblems, freeTaskId, regroupAsGuard, prerequisitesOf, temporaryLeftFor } from './slice-spec.mjs'
import { mutationPending, requireEvidence, passingAtRed, run, runsConfiguredCommand } from './slice-evidence.mjs'
import { unchangedCompanions, missingFinishedTests, missingTestsOfDoneSlices, DONE_TEST_GONE, lockReviewedTest, requireUnchangedTest, testFilesOf, taskCountAdvice, cycleSizeAdvice, changesInTree, requirePlaceholdersOnly, requireNoNewFiles, uncommittedProduction, featureBranchOf } from './slice-code.mjs'
import { addNote } from './slice-handoff.mjs'

export const init = (dir) => {
  if (existsSync(statePath(dir))) throw new SliceError(`${statePath(dir)} already exists`)
  if (!consentGiven(dir) && ANY_CONSENT.test(briefText(join(dir, 'brief.md'))) && !SHARED_CONSENT.test(briefText(join(dir, 'brief.md')))) {
    throw new SliceError('Consent: holds the requester\'s literal words in quotes, for example Consent: "go ahead" (2026-11-29). Never write it for them.')
  }
  if (sharedConsentProblem(dir)) throw new SliceError(sharedConsentProblem(dir))
  if (!consentGiven(dir)) throw new SliceError(
      'brief.md has no Consent. The requester must consent before the pipeline starts, in this brief or in the feature brief that lists this slice (Consent: see specs/NNN-name/brief.md).',
    )
  const choices = choiceProblems(dir, { answered: true })
  if (choices.length > 0) throw new SliceError(`The requester has not chosen yet:\n- ${choices.join('\n- ')}`)
  const acs = acsOf(dir)
  const invest = investProblems(dir)
  if (invest.length > 0) throw new SliceError(`The slice is not INVEST yet:\n- ${invest.join('\n- ')}`)
  const plan = planProblems(dir)
  if (plan.length > 0) throw new SliceError(`The plan leaves out what the change brings along (slice plan ${dir}):\n- ${plan.join('\n- ')}`)
  const gates = headerList(readFileSync(join(dir, 'spec.md'), 'utf8'), 'Human gates')
  if (gates.length > 0 && !operatorChecked(dir)) throw new SliceError(
      `spec.md names the human gates ${gates.join(', ')}, but no brief has the requester's answer. Ask with the consent (harness-loop §2) and write it on "Operator check:" in the feature brief.`,
    )
  pointSpecKitAt(dir)
  return save(dir, {
    slice: dir.split('/').filter(Boolean).pop(),
    base: headCommit(repositoryOf(dir)),
    startedAt: new Date().toISOString(),
    stage: 1,
    ac: null,
    acs,
    cycles: cyclesOf(dir, acs),
    cycle: -1,
    acsDone: [],
    reviewRounds: { 5: 0 },
    driftRestarts: 0,
    blocked: null,
    seq: 0,
    verdicts: [],
    evidence: [],
  })
}

export const restart = (dir, answer) => {
  const state = load(dir)
  if (!state.blocked) throw new SliceError('Only a blocked slice restarts, on the human answer to its question: slice verdict <dir> CANNOT_JUDGE "<question>", ask (harness-loop §5), then slice restart <dir> "<answer>"')
  if (!answer) throw new SliceError('Record the human answer: slice restart <dir> "<answer>"')
  const { restarts = [], verdicts, evidence, cycles, base, startedAt, blocked } = state
  const acs = acsOf(dir)
  return save(dir, {
    ...state,
    base: headCommit(repositoryOf(dir)),
    stage: 1,
    ac: null,
    acs,
    cycles: cyclesOf(dir, acs),
    cycle: -1,
    acsDone: [],
    reviewRounds: { 5: 0 },
    driftRestarts: 0,
    blocked: null,
    handoffs: {},
    verdicts: [{ seq: ++state.seq, stage: 1, ac: null, value: 'HUMAN', note: `restart: ${answer}`, at: new Date().toISOString() }],
    evidence: [],
    restarts: [...restarts, { base, startedAt, blocked, cycles, verdicts, evidence }],
  })
}

const REVIEWERS_OF_STAGE = { 5: ['reviewer'], 8: ['reviewer'], 10: ['reviewer'] }
export const sliceReviewed = (state) => state.cycles.length > 1
const FINDINGS_ROW = /^\s*\|.+\|\s*$/m
const BLOCKING_ROW = /^\s*\|\s*\**blocking\**\s*\|/im

const requireReviewReport = (state, note) => {
  const { stage } = state
  const reviewers = REVIEWERS_OF_STAGE[stage]
  if (!reviewers || (stage === 8 && !sliceReviewed(state))) return
  const named = (reviewer) => new RegExp(`(^|[^\\w-])${reviewer}\\b`, 'm').test(note)
  const states = (verdicts) => reviewers.some((reviewer) => new RegExp(`(^|[^\\w-])${reviewer}:\\s*\\**(${verdicts})\\b`, 'm').test(note))
  const otherVerdict = states('NEEDS_FIX|CANNOT_JUDGE') || (!states('PASS') && /\b(NEEDS_FIX|CANNOT_JUDGE)\b/.test(note))
  if (otherVerdict || BLOCKING_ROW.test(note)) {
    throw new SliceError(`The report has a blocking finding or another verdict, so stage ${stage} is not a PASS: slice verdict <dir> NEEDS_FIX "<findings>". A PASS report that only mentions an earlier verdict starts with "${reviewers[0]}: PASS".`)
  }
  if (reviewers.every(named) && (/no blocking findings/i.test(note) || FINDINGS_ROW.test(note))) return
  const example = reviewers.map((reviewer) => `${reviewer}: no blocking findings`).join('; ')
  throw new SliceError(
    `A stage-${stage} PASS records the report of the ${reviewers.join(' and ')}: slice verdict <dir> PASS "${example}", or its findings table.`,
  )
}

const TIDY_UPS = /\btidy-ups?\b/i
const NO_TIDY_UPS = /\b(no|without)\s+tidy-ups?\b|\btidy-ups?\b\W*(there\s+(is|are)\s+)?(none|nothing|no\b|n\/a|-\s*$)/im

const requireBuilderForTidyUps = (state, note) => {
  const byBuilder = (text) => /(^|[^\w-])builder\b/m.test(text)
  if (state.stage === 8 && TIDY_UPS.test(note) && !NO_TIDY_UPS.test(note) && !byBuilder(note)) {
    throw new SliceError(
      'The slice review listed Tidy-ups, so the builder applies them before the mutation run: brief it with those items, run the checks again on its commit, and record both reports (slice verdict <dir> PASS "reviewer: … Tidy-ups: …; builder: <what changed>").',
    )
  }
  if (![6, 7].includes(state.stage)) return
  const review = state.verdicts.findLast((item) => item.stage === 5 && item.value === 'PASS')
  if (!review || !TIDY_UPS.test(review.note) || NO_TIDY_UPS.test(review.note)) return
  if (byBuilder(note) || state.verdicts.some((item) => item.seq > review.seq && item.stage === 6 && item.value === 'PASS' && byBuilder(item.note))) return
  throw new SliceError(
    `The review listed Tidy-ups, so the builder applies them: brief it with those items and record its report (slice verdict <dir> PASS "builder: <what changed>").`,
  )
}

const regroupPassingTests = (dir, state) => {
  const { passed, failed } = passingAtRed(state)
  const cycle = currentCycle(state)
  if (!passed.length || passed.length + failed.length !== testsOf(cycle).length) return
  const id = failed.length ? freeTaskId(dir, cycle.id) : cycle.id
  regroupAsGuard(dir, cycle.id, passed, id)
  if (failed.length) {
    Object.assign(cycle, { tests: failed, test: failed[0].test, file: failed[0].file })
    state.cycles.splice(state.cycle + 1, 0, { id, ac: cycle.ac, kind: 'guard', test: passed[0].test, file: passed[0].file, tests: passed })
  } else cycle.kind = 'guard'
  const note = failed.length
    ? `moved ${passed.map(testLabel).join(', ')} to Guard ${id} in tasks.md: they passed before any code, so they run after ${cycle.id}`
    : `${id} is a Guard now, in tasks.md too: its tests passed before any code`
  state.verdicts.push({ seq: ++state.seq, stage: 2, ac: state.ac, value: 'SYNC', note, at: new Date().toISOString() })
  save(dir, state)
  console.warn(`! ${note}`)
}

const acceptedOn = (state, feature, accept) =>
  !accept || state.evidence.some((item) => item.exit === 0 && runsConfiguredCommand(item.command, accept) && feature.holds(item.head))

const requireFeatureBranchHeld = (dir, state, accept) => {
  const feature = featureBranchOf(dir)
  if (!feature) return
  if (!feature.holds('HEAD')) {
    throw new SliceError(`${feature.name} moved on while this slice was built, and the slice is done on the code it joins: git merge ${feature.name} here, settle what conflicts, commit, then slice stage ${dir} runs the checks on the merged code.`)
  }
  if (!acceptedOn(state, feature, accept)) {
    throw new SliceError(`Acceptance ran before ${feature.name} was merged in, so nothing shows this slice still does its job next to the others: slice stage ${dir} runs it on the merged code.`)
  }
}

export const verdict = (dir, value, note = '', root = '.') => {
  if (!VERDICTS.includes(value)) throw new SliceError(`Verdict must be one of ${VERDICTS.join(', ')}`)
  const state = load(dir)
  if (state.blocked) throw new SliceError(`Blocked: ${state.blocked}`, 3)
  if (value === 'PASS') {
    if (state.stage === 2) regroupPassingTests(dir, state)
    requireReviewReport(state, note)
    requireBuilderForTidyUps(state, note)
    if (state.stage === 9 && existsSync(join(root, '.harness', 'config.yml')) && !readConfigValue(root, 'accept')) {
      throw new SliceError('commands.accept is not set in .harness/config.yml. Acceptance runs it at stage 9; add the repository\'s acceptance recipe (skill harness-start, practice task-runner).')
    }
    const webScan = touchesUi(dir, root) ? readConfigValue(root, 'web_scan') : null
    const mutationOn = readConfigValue(root, 'mode', 'mutation') !== 'off'
    const commands = { fastCheck: readFastCheck(root), webScan, accept: readConfigValue(root, 'accept'), check: readConfigValue(root, 'check'), test: readConfigValue(root, 'test'), mutation: mutationOn ? readConfigValue(root, 'mutation') : null, head: headCommit(root) }
    if (state.stage === 10) requireFeatureBranchHeld(dir, state, commands.accept)
    requireEvidence(state, commands, journeysOf(dir, state))
    if (state.stage === 2) requirePlaceholdersOnly(dir, currentCycle(state))
    if (state.stage === 2 && isGuard(currentCycle(state))) requireNoNewFiles(dir, currentCycle(state))
    const stageWork = state.stage === 1 ? stageWorkProblem(dir) : null
    if (stageWork) throw new SliceError(stageWork)
    const groups = state.stage === 1 ? [...taskGroupProblems(dir), ...uncoveredAcProblems(dir), ...testCommandProblems(dir)] : []
    if (groups.length) throw new SliceError(`tasks.md:\n- ${groups.join('\n- ')}`)
    const replanned = state.stage === 1 ? planProblems(dir).filter((problem) => /^(Human gates|Temporary):/.test(problem)) : []
    if (replanned.length) throw new SliceError(`spec.md (slice plan ${dir}):\n- ${replanned.join('\n- ')}`)
    const unchanged = state.stage === 10 ? unchangedCompanions(dir, state) : []
    if (unchanged.length) {
      const temporary = temporaryLeftFor(dir)
      const temporaryNote = temporary.filter(({ path }) => unchanged.includes(path)).map(({ path, from }) => ` ${path} still holds what ${from} left for this slice to take out (its "Temporary:"): remove it, Checked does not cover it.`).join('')
      throw new SliceError(`${unchanged.map((path) => `${path} is planned in "Touches:" but did not change`).join('; ')}.${temporaryNote} The owner updates it (slice handoff ${dir} 1 for docs), or moves it to "Checked:" in spec.md with the reason in plan.md when it already fits, then drift runs again.`)
    }
  }
  if (value === 'NEEDS_FIX' || value === 'CANNOT_JUDGE') addNote(dir, state, value, note)
  state.verdicts.push({ seq: ++state.seq, stage: state.stage, ac: state.ac, value, note, at: new Date().toISOString() })

  if (value === 'NEEDS_FIX' && FIX_STAGE_FOR_REVIEW[state.stage]) {
    const limit = readLimits(root).review_rounds
    state.reviewRounds[state.stage] += 1
    if (state.reviewRounds[state.stage] > limit) {
      state.blocked = `stage ${state.stage} needed more than ${limit} fix rounds; ask a human`
      save(dir, state)
      throw new SliceError(state.blocked, 3)
    }
    const cycle = currentCycle(state)
    if (state.stage === 5 && cycle) cycle.reviewedTest = null
    state.stage = state.stage === 5 && isGuard(cycle) ? 2 : FIX_STAGE_FOR_REVIEW[state.stage]
  } else if (value === 'NEEDS_FIX' && state.stage === 10) {
    const limit = readLimits(root).drift_restarts
    state.driftRestarts += 1
    if (state.driftRestarts > limit) {
      state.blocked = `drift still found after ${limit} fix rounds; ask a human`
      save(dir, state)
      throw new SliceError(state.blocked, 3)
    }
  } else if (value === 'CANNOT_JUDGE') {
    state.blocked = `stage ${state.stage} could not judge: ${note || 'no reason given'}; ask a human`
  }
  return save(dir, state)
}

const startNextCycle = (state) => {
  state.cycle += 1
  state.reviewRounds = { 5: 0 }
  const next = currentCycle(state)
  state.acsDone = finishedAcs(state)
  state.ac = next?.ac ?? null
  state.stage = next ? 2 : 8
}

export const awaitingReview = (state) => state.cycles.slice(0, Math.max(state.cycle, 0)).filter((cycle) => cycle.reviewPending)

const unfinishedPrerequisites = (dir) =>
  prerequisitesOf(dir)
    .map((name) => ({ name, at: join(dirname(dir), name) }))
    .filter(({ at }) => existsSync(join(at, 'spec.md')))
    .map(({ name, at }) => ({ name, stage: existsSync(statePath(at)) ? load(at).stage : null }))
    .filter(({ stage }) => stage !== 'done')
    .map(({ name, stage }) => `${name} (${stage === null ? 'not started' : `stage ${stage}`})`)

export const advance = (dir) => {
  const state = load(dir)
  if (state.blocked) throw new SliceError(`Blocked: ${state.blocked}`, 3)
  const last = state.verdicts.at(-1)
  if (last?.value !== 'PASS' || last.stage !== state.stage || last.ac !== state.ac) {
    throw new SliceError(`Stage ${state.stage} has no PASS verdict yet since it was last entered`)
  }

  if (state.cycle >= state.cycles.length) state.acsDone = finishedAcs(state)
  if (state.stage === 1) {
    const waitsFor = unfinishedPrerequisites(dir)
    if (waitsFor.length) {
      throw new SliceError(`The plan is ready, and the first test waits for ${waitsFor.join(', ')}: a prerequisite slice is done first. Finish it, then run slice advance ${dir} again.`)
    }
    if (state.cycle < 0) state.base = headCommit(repositoryOf(dir))
    applyTasks(dir, state)
    const tasks = taskCountAdvice(state.cycles, readLimits(repositoryOf(dir)))
    if (tasks) console.warn(`! ${tasks}`)
    if (state.cycle < 0) state.cycle = 0
    const next = currentCycle(state)
    if (next) {
      state.ac = next.ac
      state.stage = 2
    } else if (state.cycles.some((cycle) => cycle.reviewPending)) {
      state.cycle = state.cycles.length - 1
      state.ac = currentCycle(state).ac
      state.stage = 5
    } else {
      const handedBackFrom = state.verdicts.findLast((item) => item.value === 'HANDOFF')?.stage
      state.ac = null
      state.stage = [8, 10].includes(handedBackFrom) ? handedBackFrom : 9
    }
  } else if (state.stage === 2 && isGuard(currentCycle(state))) {
    if (state.cycles[state.cycle + 1]) {
      currentCycle(state).reviewPending = true
      startNextCycle(state)
    } else state.stage = 5
  } else if (state.stage === 2) {
    lockReviewedTest(dir, currentCycle(state))
    state.stage = 4
  } else if (state.stage === 4 || state.stage === 5) {
    const cycle = currentCycle(state)
    if (state.stage === 4 && testFilesOf(cycle).length && !cycle.reviewedTest) lockReviewedTest(dir, cycle)
    else requireUnchangedTest(dir, cycle)
    const advice = state.stage === 4 ? cycleSizeAdvice(changesInTree(dir), readLimits(repositoryOf(dir)), languageOf(repositoryOf(dir))) : null
    if (advice) console.warn(`! ${advice}`)
    if (state.stage === 5) for (const reviewed of state.cycles) delete reviewed.reviewPending
    state.stage = ORDER[ORDER.indexOf(state.stage) + 1]
  } else if (state.stage === 7) {
    const gone = missingTestsOfDoneSlices(dir)
    if (gone.length) throw new SliceError(`${DONE_TEST_GONE}\n- ${gone.join('\n- ')}`)
    const uncommitted = uncommittedProduction(dir)
    if (uncommitted.length) {
      throw new SliceError(`Commit the refactor first: git add ${uncommitted.join(' ')} && git commit. The next cycle starts at stage 2, which commits only placeholder signatures.`)
    }
    startNextCycle(state)
  } else if (state.stage === 10) {
    const missing = missingFinishedTests(dir, state)
    if (missing.length) throw new SliceError(`The slice cannot be done while a finished cycle's test is gone:\n- ${missing.join('\n- ')}`)
    const gone = missingTestsOfDoneSlices(dir)
    if (gone.length) throw new SliceError(`${DONE_TEST_GONE}\n- ${gone.join('\n- ')}`)
    state.stage = 'done'
    rmSync(scratchOf(dir), { recursive: true, force: true })
  } else {
    state.stage = ORDER[ORDER.indexOf(state.stage) + 1]
  }
  return save(dir, state)
}

const BUILDER_STAGES = [2, 4, 6, 7, 9]

const stageCommands = (dir, state, root) => {
  const cycle = currentCycle(state)
  const value = (key) => readConfigValue(root, key)
  const tests = () => {
    const each = testsOf(cycle).map((test) => cycleTestCommands(root, test, true))
    if (!each.length || each.some((commands) => commands.length !== 1)) {
      throw new SliceError(`slice stage cannot tell the one command of each cycle test from commands.test_one; run them as slice status ${dir} shows.`)
    }
    return each.flat()
  }
  const mutationOn = readConfigValue(root, 'mode', 'mutation') !== 'off'
  const needed = {
    2: () => [value('format'), ...tests(), readFastCheck(root)],
    4: () => [value('format'), ...tests(), readFastCheck(root)],
    5: () => [],
    6: () => [value('format'), readFastCheck(root)],
    7: () => [value('format'), value('check'), value('test'), readFastCheck(root)],
    8: () => [readFastCheck(root), value('check'), value('test'), mutationOn && mutationPending(state, value('mutation'), headCommit(root)) ? value('mutation') : null],
    9: () => [value('up'), value('accept')],
    10: () => {
      const feature = featureBranchOf(dir)
      const again = feature?.holds('HEAD') && !acceptedOn(state, feature, value('accept'))
      return [readFastCheck(root), value('check'), value('test'), touchesUi(dir, root) ? value('web_scan') : null, ...(again ? [value('up'), value('accept')] : [])]
    },
  }
  return { commands: [...new Set(needed[state.stage]().filter(Boolean))], mayFail: state.stage === 2 && !isGuard(cycle) ? tests() : [] }
}

const lastLines = (output, count) => output.trim().split('\n').slice(-count).join('\n')

export const stage = (dir, note = '', root = '.', options = {}) => {
  const state = load(dir)
  if (state.blocked) throw new SliceError(`Blocked: ${state.blocked}`, 3)
  const at = state.stage
  if (!(at in { 2: 1, 4: 1, 5: 1, 6: 1, 7: 1, 8: 1, 9: 1, 10: 1 })) throw new SliceError(`Stage ${at} has no commands to run: slice status ${dir}`)
  const { commands, mayFail } = stageCommands(dir, state, root)
  const lines = []
  for (const command of commands) {
    const { exit, output } = run(dir, at, command, { cwd: root, ...options })
    lines.push(`$ ${command} → exit ${exit}`)
    if (exit !== 0 && mayFail.includes(command)) lines.push(lastLines(output, 8))
    else if (exit !== 0) throw new SliceError(`${lines.join('\n')}\n${lastLines(output, 30)}\nFix the cause, then run slice stage ${dir} again.`)
  }
  if (!BUILDER_STAGES.includes(at) && !(at === 8 && !sliceReviewed(state))) return { lines, state: load(dir), passed: false }
  verdict(dir, 'PASS', note || 'slice stage: every run this stage needs is recorded', root)
  return { lines, state: advance(dir), passed: true }
}

const applyTasks = (dir, state) => {
  const changes = []
  const specAcs = acsOf(dir)
  const newAcs = specAcs.filter((ac) => !state.acs.includes(ac))
  if (newAcs.length > 0) {
    state.acs = [...state.acs, ...newAcs]
    changes.push(`learned ${newAcs.join(', ')} from spec.md`)
  }
  const fromTasks = cyclesOf(dir, state.acs).filter((cycle) => cycle.test)
  const firstWaiting = state.stage === 1 ? Math.max(state.cycle, 0) : state.cycle + 1
  state.cycles.forEach((cycle, index) => {
    const latest = fromTasks.find((candidate) => candidate.id === cycle.id)
    if (!latest || index < firstWaiting) return
    if (latest.kind !== cycle.kind || JSON.stringify(testsOf(latest)) !== JSON.stringify(testsOf(cycle)) || latest.ac !== cycle.ac) {
      state.cycles[index] = latest
      changes.push(`updated ${cycle.id}`)
    }
  })
  const listed = new Set(fromTasks.map((cycle) => cycle.id))
  const gone = state.cycles.filter((cycle, index) => index >= firstWaiting && cycle.test && !listed.has(cycle.id))
  if (gone.length > 0) {
    state.cycles = state.cycles.filter((cycle) => !gone.includes(cycle))
    changes.push(`dropped ${gone.map((cycle) => cycle.id).join(', ')}, gone from tasks.md`)
  }
  const known = new Set(state.cycles.map((cycle) => cycle.id))
  for (const cycle of fromTasks.filter((candidate) => !known.has(candidate.id))) {
    if (state.acsDone.includes(cycle.ac) && state.stage !== 1) {
      throw new SliceError(`${cycle.id} belongs to ${cycle.ac}, which is already done; hand the plan back first (slice handoff <dir> 1)`)
    }
    state.acsDone = state.acsDone.filter((ac) => ac !== cycle.ac)
    const lastOfAc = state.cycles.findLastIndex((existing) => existing.ac === cycle.ac)
    state.cycles.splice(Math.max(lastOfAc, state.cycle) + 1, 0, cycle)
    changes.push(`added ${cycle.id}`)
  }
  const covered = new Set(state.cycles.map((cycle) => cycle.ac))
  for (const ac of state.acs.filter((candidate) => !covered.has(candidate) && !state.acsDone.includes(candidate))) {
    state.cycles.push({ id: ac, ac, kind: 'red', test: null, file: null })
    changes.push(`added placeholder ${ac}`)
  }
  const acsWithTests = new Set(state.cycles.filter((cycle) => cycle.test).map((cycle) => cycle.ac))
  const placeholders = state.cycles.filter((cycle, index) => index >= firstWaiting && !cycle.test && acsWithTests.has(cycle.ac))
  if (placeholders.length > 0) {
    state.cycles = state.cycles.filter((cycle) => !placeholders.includes(cycle))
    changes.push(`dropped placeholders ${placeholders.map((cycle) => cycle.id).join(', ')}`)
  }
  const started = state.cycles.slice(0, firstWaiting)
  const waiting = state.cycles.slice(firstWaiting)
  const orderOf = (cycle) => {
    const position = fromTasks.findIndex((candidate) => candidate.id === cycle.id)
    return position === -1 ? Number.MAX_SAFE_INTEGER : position
  }
  const reordered = [...waiting].sort((a, b) => orderOf(a) - orderOf(b))
  if (reordered.some((cycle, index) => cycle !== waiting[index])) {
    state.cycles = [...started, ...reordered]
    changes.push('reordered waiting cycles to follow tasks.md')
  }
  return changes
}

export const retire = (dir, id, reason) => {
  const state = load(dir)
  if (state.blocked) throw new SliceError(`Blocked: ${state.blocked}`, 3)
  if (state.stage !== 8) throw new SliceError('A test is retired only at stage 8, when the slice review found another test of this slice proving the same behaviour.')
  const cycle = state.cycles.find((candidate) => candidate.id === id && candidate.test)
  if (!cycle || cycle.retired) throw new SliceError(`slice retire <dir> <task> "<the test that proves the same, path:line>": ${id ?? 'the task'} is not a task of this slice with a test still kept.`)
  if (!reason) throw new SliceError('Name the test that proves the same behaviour: slice retire <dir> <task> "<test name> in <file>"')
  if (!state.cycles.some((other) => other !== cycle && other.ac === cycle.ac && other.test && !other.retired)) {
    throw new SliceError(`${id} is the last test task of ${cycle.ac}: an acceptance criterion keeps a test.`)
  }
  cycle.retired = reason
  state.verdicts.push({ seq: ++state.seq, stage: state.stage, ac: cycle.ac, value: 'RETIRE', note: `${id}: ${reason}`, at: new Date().toISOString() })
  return save(dir, state)
}

export const syncTasks = (dir) => {
  const state = load(dir)
  const changes = applyTasks(dir, state)
  if (changes.length === 0) throw new SliceError('tasks.md has no new or changed test tasks for cycles that have not started')
  state.verdicts.push({ seq: ++state.seq, stage: state.stage, ac: state.ac, value: 'SYNC', note: changes.join(', '), at: new Date().toISOString() })
  return save(dir, state)
}

export const check = (dir) => {
  const state = load(dir)
  const problems = []
  if (!consentGiven(dir)) problems.push(sharedConsentProblem(dir) ?? 'brief.md has no Consent')
  if (state.stage === 'done') {
    const finished = finishedAcs(state)
    const missing = state.acs.filter((ac) => !state.acsDone.includes(ac) && !finished.includes(ac))
    if (missing.length) problems.push(`done without ${missing.join(', ')}`)
    for (const stage of [9, 10]) {
      if (!state.verdicts.some((item) => item.stage === stage && item.value === 'PASS')) problems.push(`done without a PASS at stage ${stage}`)
    }
  }
  const tasks = join(dir, 'tasks.md')
  if (existsSync(tasks) && state.stage !== 'done') {
    const tickedLines = readFileSync(tasks, 'utf8').match(/^- \[[xX]\].*$/gm) ?? []
    const ticked = new Set(tickedLines.map((line, index) => line.match(/^- \[[xX]\] (T\d+[a-z]?)\b/)?.[1] ?? index)).size
    const passes = [...state.verdicts, ...(state.restarts ?? []).flatMap((earlier) => earlier.verdicts)].filter((item) => item.value === 'PASS').length
    if (ticked > passes) problems.push(`tasks.md has ${ticked} ticked tasks but only ${passes} PASS verdicts`)
  }
  if (state.stage !== 'done') problems.push(...missingFinishedTests(dir, state), ...missingTestsOfDoneSlices(dir))
  const stageWork = stageWorkProblem(dir)
  if (stageWork) problems.push(stageWork)
  const uncovered = state.stage === 1 || state.stage === 'done' ? [] : uncoveredAcProblems(dir)
  problems.push(...[...taskGroupProblems(dir), ...uncovered].map((problem) => `tasks.md: ${problem}`))
  return problems
}
