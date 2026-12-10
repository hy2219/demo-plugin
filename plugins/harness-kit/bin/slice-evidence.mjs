import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VERDICTS, SliceError } from './slice-stages.mjs'
import { repositoryOf, compileFailuresIn, cycleTestCommands, git, globPattern, languageOf, progressLinesIn, readConfigValue } from './slice-repo.mjs'
import { uncommittedProduction } from './slice-code.mjs'
import { load, save, currentCycle, headCommit, isGuard, redact, testsOf, testLabel } from './slice-state.mjs'
import { journeysOf } from './slice-spec.mjs'

const NOT_PASSED_STATUS = 'skip(ped)?|todo|pending|fixme|fail(ed|ing)?|flaky'
const NOT_PASSED = [
  /✘|×|✗|○|↓|✎|^\s*-\s|^\s*not ok\b/,
  new RegExp(`\\b(${NOT_PASSED_STATUS.toUpperCase()})\\b`),
  new RegExp(`^\\s*[^\\w\\s]*\\s*(${NOT_PASSED_STATUS})\\b|[[(#]\\s*(${NOT_PASSED_STATUS})\\b`, 'i'),
]

const journeysPassedIn = (output, journeys) => {
  const passed = output.split('\n').filter((line) => !NOT_PASSED.some((status) => status.test(line)))
  return journeys.filter((journey) => passed.some((line) => line.includes(journey)))
}

const stemOf = (file) => file.split('/').pop().split('.')[0]

const namesTest = (text, { test, file }) => text.includes(test) || (Boolean(file) && text.includes(stemOf(file)))

const runsTest = (dir, command, test) => {
  const commands = cycleTestCommands(repositoryOf(dir), test, true)
  return commands.length ? commands.includes(command.trim()) : namesTest(command, test)
}

const writtenIn = (root, { test, file }) => !file || (existsSync(join(root, file)) && readFileSync(join(root, file), 'utf8').includes(test))

const labels = (tests) => tests.map(testLabel).join(', ')

const ranTest = (item, test) => (item.targetedTests ? item.targetedTests.includes(testLabel(test)) : item.targetsCycleTest === true)
const failedOnTest = (item, test) =>
  ranTest(item, test) && (item.namedTests ? item.namedTests.includes(testLabel(test)) : item.outputNamesCycleTest === true)

const TURN_WAIT_MS = 30 * 60 * 1000
const TURN_POLL_MS = 2000

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

const holderOf = (turn) => {
  try {
    return Number(readFileSync(join(turn, 'pid'), 'utf8'))
  } catch {
    return null
  }
}

const takeAcceptanceTurn = (cwd, command, waitMs) => {
  if (!runsConfiguredCommand(command, readConfigValue(cwd, 'accept'))) return () => {}
  const shared = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (shared.status !== 0) return () => {}
  const turn = join(shared.stdout.trim(), 'harness-acceptance-turn')
  const until = Date.now() + waitMs
  for (;;) {
    try {
      mkdirSync(turn)
      writeFileSync(join(turn, 'pid'), String(process.pid))
      return () => rmSync(turn, { recursive: true, force: true })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    const holder = holderOf(turn)
    if (holder !== null && !alive(holder)) rmSync(turn, { recursive: true, force: true })
    else if (Date.now() >= until) {
      throw new SliceError(`Another slice of this repository is running acceptance (process ${holder ?? 'unknown'}), and two of them at once would start the app on the same ports: nothing is wrong with the code, run it again when that one ends.`)
    } else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, TURN_POLL_MS)
  }
}

export const run = (dir, stage, command, { cwd = '.', exec = spawnSync, turnWaitMs = TURN_WAIT_MS } = {}) => {
  const state = load(dir)
  if (state.blocked) throw new SliceError(`Blocked: ${state.blocked}`, 3)
  if (Number(stage) !== state.stage) throw new SliceError(`The slice is at stage ${state.stage}, not ${stage}`)
  const started = { stage: state.stage, ac: state.ac, cycle: state.cycle }
  const cycle = currentCycle(state)
  const endTurn = takeAcceptanceTurn(cwd, command, turnWaitMs)
  const scratch = mkdtempSync(join(tmpdir(), 'slice-run-'))
  const result = (() => {
    try {
      return exec(command, { cwd, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch, NODE_DISABLE_COMPILE_CACHE: '1' } })
    } finally {
      endTurn()
    }
  })()
  const caches = (languageOf(repositoryOf(dir)).tmp_caches ?? []).map(globPattern)
  const left = readdirSync(scratch).filter((name) => !caches.some((cache) => cache.test(name)))
  rmSync(scratch, { recursive: true, force: true })
  const leak = left.length
    ? `\nslice: the command left ${left.length} file(s) or folder(s) in its temporary directory (${left.slice(0, 3).join(', ')}): a test removes what it creates (afterEach or finally), or a repeated run such as mutation fills the disk; fix that and run again; a tool's own cache that belongs there goes on \`language.tmp_caches\` (name patterns) in .harness/code-rules.json`
    : ''
  const raw = `${result.stdout ?? ''}${result.stderr ?? ''}${leak}`
  const output = redact(raw)
  const exit = result.status ?? 1 ? result.status ?? 1 : left.length ? 1 : 0
  const latest = load(dir)
  const tree = spawnSync('git', ['status', '--porcelain', '--untracked-files=no', '--', '.', ':(exclude,glob)**/.slice-state.json'], { cwd, encoding: 'utf8' })
  const tests = testsOf(cycle)
  const targetedTests = tests.filter((test) => runsTest(dir, command, test)).map(testLabel)
  const namedTests = tests.filter((test) => namesTest(output, test)).map(testLabel)
  const writtenTests = tests.filter((test) => writtenIn(repositoryOf(dir), test)).map(testLabel)
  const journeys = started.stage === 9 ? { journeysPassed: journeysPassedIn(raw, journeysOf(dir, latest)) } : {}
  latest.evidence.push({
    seq: ++latest.seq,
    ...started,
    command,
    exit,
    targetsCycleTest: targetedTests.length > 0,
    outputNamesCycleTest: namedTests.length > 0,
    targetedTests,
    namedTests,
    writtenTests,
    tail: output.trim().split('\n').slice(-15).join('\n'),
    highlights: highlightsOf(output, progressLinesIn(repositoryOf(dir))),
    compileFailure: compileFailuresIn(repositoryOf(dir)).some((pattern) => pattern.test(output)),
    ...journeys,
    head: headCommit(cwd),
    uncommitted: tree.status === 0 ? tree.stdout.trim() !== '' || uncommittedProduction(dir).length > 0 : null,
    at: new Date().toISOString(),
  })
  save(dir, latest)
  return { exit, output }
}

export const redactEvidence = (dir) => {
  const state = load(dir)
  for (const item of state.evidence) {
    item.tail = redact(item.tail)
    item.highlights = item.highlights.map(redact)
  }
  return save(dir, state)
}

const isReport = (verdict) => VERDICTS.includes(verdict.value)

const highlightsOf = (output, progressLines) => {
  const lines = output.split('\n').map((line) => line.trim())
  const picked = []
  lines.forEach((line, index) => {
    if (progressLines.some((pattern) => pattern.test(line))) return
    if (!/(Exception|Error\b|Error:|expected|FAILED|✗|×)/.test(line)) return
    picked.push(line)
    if (lines[index + 1]) picked.push(lines[index + 1])
  })
  return [...new Set(picked)].slice(0, 10)
}

const evidenceSinceLastVerdict = (state) => {
  const last = state.verdicts.findLast((verdict) => isReport(verdict) && verdict.stage === state.stage && verdict.ac === state.ac)
  return state.evidence.filter(
    (item) => item.stage === state.stage && item.ac === state.ac && (!last || item.seq > last.seq),
  )
}

const SETUP_STEP = /^((source|\.)\s+"?\$\{?HARNESS_TOOLS\}?\/env\.sh"?|cd\s+(?![/~])(?!(.*\/)?\.\.(\/|$))[\w./-]+)$/
const ESCAPES_THE_CHAIN = /\|\||[|;`]|\$\(|(^|[^&])&([^&]|$)/

const stepsOf = (command) => (ESCAPES_THE_CHAIN.test(command) ? null : command.split('&&').map((step) => step.trim()))

export const runsConfiguredCommand = (command, configured) => {
  const steps = stepsOf(command)
  if (!configured || !steps) return false
  if (!steps.every((step) => SETUP_STEP.test(step) || step === configured || step.startsWith('just '))) return false
  const [runner, recipe, ...rest] = configured.split(/\s+/)
  if (runner !== 'just' || !recipe || rest.length > 0) return steps.includes(configured)
  return steps.some((step) => {
    const [first, ...recipes] = step.split(/\s+/)
    return first === 'just' && recipes.includes(recipe)
  })
}

const CYCLE_TEST = 'the cycle test'

const purposesOf = (item, configured, oneTest) => {
  if (item.targetsCycleTest === true) return oneTest || !item.targetedTests ? [CYCLE_TEST] : item.targetedTests.map((label) => `${CYCLE_TEST} ${label}`)
  return [configured.find((command) => runsConfiguredCommand(item.command, command))]
}

const failingAtLatestRun = (evidence, configured, { countOthers, oneTest = true }) => {
  const latest = new Map()
  for (const item of evidence) {
    for (const purpose of purposesOf(item, configured, oneTest).map((own) => own ?? (countOthers ? item.command : null))) if (purpose) latest.set(purpose, item)
  }
  return [...latest].filter(([, item]) => item.exit !== 0).map(([purpose, item]) => ({ purpose, item }))
}

const describeFailing = (failing) =>
  failing.map(({ purpose, item }) => (purpose === item.command ? `\`${item.command}\` (exit ${item.exit})` : `${purpose}: \`${item.command}\` (exit ${item.exit})`)).join('; ')

const greenRunOf = (evidence, configured) => evidence.some((item) => item.exit === 0 && runsConfiguredCommand(item.command, configured))

export const passingAtRed = (state) => {
  const cycle = currentCycle(state)
  if (state.stage !== 2 || !cycle || isGuard(cycle)) return { passed: [], failed: [] }
  const evidence = evidenceSinceLastVerdict(state)
  const failed = testsOf(cycle).filter((test) => evidence.some((item) => item.exit !== 0 && failedOnTest(item, test)))
  const passed = testsOf(cycle).filter((test) => !failed.includes(test) && evidence.some((item) => item.exit === 0 && ranTest(item, test) && (item.writtenTests?.includes(testLabel(test)) ?? true)))
  return { passed, failed }
}

const cycleTestsOf = (state) => {
  const tests = testsOf(currentCycle(state))
  return { tests, bound: tests.length > 0, each: tests.length > 1 ? 'each' : 'it' }
}

const withoutRun = (tests, evidence, matches) => tests.filter((test) => !evidence.some((item) => matches(item, test)))

const guardRun = ({ state, evidence }) => {
  const { tests, bound } = cycleTestsOf(state)
  const missing = withoutRun(tests, evidence, (item, test) => item.exit === 0 && ranTest(item, test))
  if (bound ? missing.length : !evidence.some((item) => item.exit === 0)) {
    throw new SliceError(
      `A guard test protects behaviour that already exists: record a passing run of ${bound ? labels(missing) : 'the test'} (commands.test_one).`,
    )
  }
}

const redRun = ({ state, evidence }) => {
  const { tests, bound, each } = cycleTestsOf(state)
  const anyRed = evidence.findLast((item) => item.exit !== 0)
  if (!anyRed) throw new SliceError('Stage 2 needs Red: run the new test with `slice run` and let it fail.')
  const missing = withoutRun(tests, evidence, (item, test) => item.exit !== 0 && failedOnTest(item, test))
  if (missing.length) {
    throw new SliceError(
      `Red must come from this cycle's test ${labels(missing)}: run ${each} with commands.test_one so the command names it and its failure output shows it.`,
    )
  }
  const reds = bound ? tests.map((test) => evidence.findLast((item) => item.exit !== 0 && failedOnTest(item, test))) : [anyRed]
  if (reds.some((red) => red.compileFailure)) {
    throw new SliceError(
      'The test fails to compile, which is not Red. Add the missing signature with a placeholder body (one that only raises a not-implemented error, or a placeholder that `language.placeholders` in .harness/code-rules.json names), or, when it needs a build file, a module, a dependency or a change to an existing signature, add that first with no behaviour; then run the test again.',
    )
  }
}

const noCheckStillFailing = ({ state, evidence, commands: { fastCheck, accept, check, test, webScan } }) => {
  const { tests } = cycleTestsOf(state)
  const green = evidence.findLast((item) => item.exit === 0)
  if (!green) throw new SliceError(`Stage ${state.stage} needs a passing run recorded with \`slice run\`.`)
  const configured = [fastCheck, accept, check, test, webScan].filter(Boolean)
  const failing = failingAtLatestRun(evidence, configured, { countOthers: !configured.length, oneTest: tests.length <= 1 })
  if (failing.length) {
    throw new SliceError(
      `Stage ${state.stage} has checks that still fail at their latest run: ${describeFailing(failing)}. Fix the cause or the command, then run the same check again with \`slice run <dir> ${state.stage} -- "<command>"\`: its latest green run replaces the failure, which stays in the record.`,
    )
  }
}

const refactorRuns = ({ evidence, commands: { check, test } }) => {
  for (const [name, configured] of [['check', check], ['test', test]]) {
    if (configured && !greenRunOf(evidence, configured)) {
      throw new SliceError(`A refactor PASS needs a green run of commands.${name}: slice run <dir> 7 -- "${configured}"`)
    }
  }
}

const committedRuns = ({ state, evidence, commands: { fastCheck, check, test, head } }) => {
  const committed = head ? evidence.filter((item) => item.head === head && item.uncommitted === false) : evidence
  for (const [name, configured] of [['fast_check', fastCheck], ['check', check], ['test', test]]) {
    if (configured && !greenRunOf(committed, configured)) {
      throw new SliceError(
        `The stage-${state.stage} PASS needs a green run of commands.${name} on the committed code: commit or restore every change first (git status shows none), then slice run <dir> ${state.stage} -- "${configured}"`,
      )
    }
  }
}

export const mutationPending = (state, mutation, head) => {
  if (!mutation || state.cycles.every(isGuard)) return null
  const tidied = (item) => item.stage === 8 && (!head || (item.head === head && item.uncommitted === false))
  const latest = evidenceSinceLastVerdict(state).findLast((item) => tidied(item) && runsConfiguredCommand(item.command, mutation))
  return latest?.exit === 0 ? null : { latest }
}

const mutationRun = ({ state, commands: { mutation, head } }) => {
  const pending = mutationPending(state, mutation, head)
  if (!pending) return
  throw new SliceError(
    `Stage 8 judges the slice's tests by commands.mutation, once, on the tidied and committed code: slice run <dir> 8 -- "${mutation}"${pending.latest ? ` (its latest run exited ${pending.latest.exit}: each surviving mutant goes back to its test, slice handoff <dir> 2 naming the task)` : ''}`,
  )
}

const acceptRun = ({ evidence, journeys, commands: { accept } }) => {
  if (!accept) return
  if (!evidence.some((item) => item.exit === 0 && runsConfiguredCommand(item.command, accept))) {
    throw new SliceError(`Acceptance needs a green run of commands.accept: slice run <dir> 9 -- "${accept}"`)
  }
  const shown = evidence.filter((item) => item.exit === 0 && runsConfiguredCommand(item.command, accept)).flatMap((item) => item.journeysPassed ?? [])
  const unshown = journeys.filter((journey) => !shown.includes(journey))
  if (unshown.length > 0) {
    throw new SliceError(
      `This slice has a user-visible journey (${journeys.join(', ')}): acceptance needs a green run of commands.accept whose output shows a passing test named after each of them, and none shows ${unshown.join(', ')}. Write the E2E test, title it with the feature-map ID, and run: slice run <dir> 9 -- "${accept}"`,
    )
  }
}

const greenCycleTests = ({ state, evidence }) => {
  const { tests, each } = cycleTestsOf(state)
  const missing = withoutRun(tests, evidence, (item, test) => item.exit === 0 && ranTest(item, test))
  if (missing.length) {
    throw new SliceError(`Green must come from this cycle's test ${labels(missing)}: record a passing run of ${each} with commands.test_one.`)
  }
}

const redFastCheck = ({ evidence, commands: { fastCheck } }) => {
  if (!fastCheck) return
  const latestGate = evidence.findLast((item) => runsConfiguredCommand(item.command, fastCheck))
  if (latestGate?.exit !== 0) {
    throw new SliceError(
      `The Red test needs a green run of commands.fast_check (format, lint, types) before it is locked, so no later stage has to change it: slice run <dir> 2 -- "${fastCheck}"`,
    )
  }
}

const greenFastCheck = ({ state, evidence, commands: { fastCheck } }) => {
  if (!fastCheck) return
  const gate = evidence.findLast((item) => item.exit === 0 && runsConfiguredCommand(item.command, fastCheck))
  if (!gate) throw new SliceError(`Stage ${state.stage} needs a green run of commands.fast_check: slice run <dir> ${state.stage} -- "${fastCheck}"`)
}

const driftChecks = ({ evidence, commands: { fastCheck, accept, check, test, webScan } }) => {
  const isAdvice = (item) => webScan && runsConfiguredCommand(item.command, webScan)
  if (webScan && !evidence.some(isAdvice)) {
    throw new SliceError(`Stage 10 of a slice that touches the UI needs commands.web_scan recorded: slice run <dir> 10 -- "${webScan}" (its findings are advice)`)
  }
  const configured = [fastCheck, accept, check, test].filter(Boolean)
  const failed = failingAtLatestRun(evidence.filter((item) => !isAdvice(item)), configured, { countOthers: true })
  if (failed.length) {
    throw new SliceError(
      `Stage 10 has checks that still fail at their latest run: ${describeFailing(failed)}. Fix the cause or the command, then run the same check again with \`slice run <dir> 10 -- "<command>"\`.`,
    )
  }
}

const REQUIRED_AT = {
  guard: [guardRun],
  2: [redRun, redFastCheck],
  4: [noCheckStillFailing, greenCycleTests, greenFastCheck],
  6: [noCheckStillFailing, greenFastCheck],
  7: [noCheckStillFailing, refactorRuns, greenFastCheck],
  9: [noCheckStillFailing, acceptRun],
  8: [committedRuns, mutationRun],
  10: [committedRuns, driftChecks],
}

export const requireEvidence = (state, commands, journeys = []) => {
  const stage = state.stage === 2 && isGuard(currentCycle(state)) ? 'guard' : state.stage
  const context = { state, evidence: evidenceSinceLastVerdict(state), commands, journeys }
  for (const requirement of REQUIRED_AT[stage] ?? []) requirement(context)
}
