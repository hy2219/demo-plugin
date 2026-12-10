import { STAGES } from './slice-stages.mjs'
import { readConfigValue, readFastCheck, cycleTestCommands, missingTestOne } from './slice-repo.mjs'
import { currentCycle, isGuard, testLabel, testsOf } from './slice-state.mjs'
import { journeysOf, missingTestOneHint, touchesUi } from './slice-spec.mjs'
import { mutationPending } from './slice-evidence.mjs'
import { testFilesOf } from './slice-code.mjs'

const quoted = (command, fallback) => (command ? `"${command}"` : fallback)
export const nextStep = (state, dir = '<dir>', root = '.') => {
  if (state.stage === 'done') return [`next: commit the slice state (git add ${dir}/.slice-state.json && git commit), then the next slice in the brief`]
  if (state.blocked) return [`next: ask a human, then slice unblock ${dir} "<their answer>"; when the record itself is what is wrong (a test or task judged as what it is not), slice restart ${dir} "<their answer>" starts the slice over from tasks.md and keeps the old record`]
  const cycle = currentCycle(state)
  const fastCheck = quoted(readFastCheck(root), '"<commands.fast_check>"')
  const pass = `slice verdict ${dir} PASS "<note>", then slice advance ${dir}`
  const tests = testsOf(cycle)
  const runOf = (test) => {
    const missing = missingTestOne(root, test?.file)
    if (missing) return `"<command naming the test>" (${missingTestOneHint(missing)})`
    return cycleTestCommands(root, test, true).map((command) => `"${command}"`).join(' or ') || '"<command naming the test>"'
  }
  const reopened = testFilesOf(cycle).length > 0 && !cycle?.reviewedTest
  const lock = reopened
    ? "the review reopened the cycle's tests for this fix round, so change them only as its findings say; they lock again when this stage passes"
    : "the cycle's tests are locked, so never edit them"
  const testRuns = (stage) => [...new Set(tests.length ? tests.map(runOf) : [runOf(null)])].map((command) => `slice run ${dir} ${stage} -- ${command}`).join('; ')
  const test = tests.length ? tests.map(({ test, file }) => `\`${test}\`${file ? ` in ${file}` : ''}`).join(', ') : 'one test for the AC'
  const its = tests.length > 1 ? 'each' : 'it'
  const webScanCommand = touchesUi(dir, root) ? readConfigValue(root, 'web_scan') : null
  const webScan = webScanCommand ? `, and the web scan ${quoted(webScanCommand, 'commands.web_scan')} (its findings are advice)` : ''
  const mutationCommand = readConfigValue(root, 'mode', 'mutation') !== 'off' ? readConfigValue(root, 'mutation') : null
  const mutation = mutationPending(state, mutationCommand) ? `, then once "${mutationCommand}"` : ''
  const reviewed = state.cycles.length > 1
  const inOne = `or all of it in one command: slice stage ${dir}`
  const unreviewed = state.cycles.slice(0, Math.max(state.cycle, 0)).filter((earlier) => earlier.reviewPending)
  const guards = unreviewed.length ? `; and the Guard tests no review has seen yet: ${unreviewed.map((earlier) => `${earlier.id} ${testsOf(earlier).map(testLabel).join(', ')}`).join('; ')}` : ''
  const steps = {
    1: [`spec-aligner: spec, plan and tasks.md agree with the code and the docs; every changed doc is on Touches:`, `then (orchestrator): ${pass}`],
    2: isGuard(cycle)
      ? [`builder: write ${test}; ${its} must PASS on its first run (the behaviour exists): ${testRuns(2)}`, `a green fast check: slice run ${dir} 2 -- ${fastCheck}`, `then: ${pass} (no stage 4; the next cycle's review covers this test, its own review when it is the last cycle)`, inOne]
      : [
          `builder: write ${test}, and any new function it calls as a placeholder signature only`,
          `Red: ${testRuns(2)}; ${its} must fail at runtime because the behaviour is missing, never on a compile or setup error`,
          `a green fast check: slice run ${dir} 2 -- ${fastCheck}`,
          `then: ${pass}`,
          inOne,
        ],
    4: [`builder: the smallest change that makes ${test} pass; ${lock}`, `Green: ${testRuns(4)}`, `a green fast check: slice run ${dir} 4 -- ${fastCheck}`, `then: ${pass}`, inOne],
    5: [`reviewer: the test against its AC, the change against the architecture${guards}`, `then (orchestrator): slice verdict ${dir} PASS "reviewer: no blocking findings" (or its findings table), then slice advance ${dir}; or NEEDS_FIX "<findings>" back to stage ${isGuard(cycle) ? 2 : 4}; slice notes ${dir} shows earlier findings`],
    6: [`builder, only for the tidy-ups the review listed: slice run ${dir} 6 -- ${fastCheck}`, `then: ${pass}`, inOne],
    7: [`builder, only for the tidy-ups the review listed: green ${quoted(readConfigValue(root, 'check'), 'commands.check')} and ${quoted(readConfigValue(root, 'test'), 'commands.test')} and the fast check, each with slice run ${dir} 7 -- "<command>"`, `then: ${pass}; it moves to the next cycle or to the slice tidy`, inOne],
    8: [
      ...(reviewed
        ? [
            `reviewer, on the whole slice (git diff ${state.base ?? '<base>'}..HEAD): under Tidy-ups, each rule checked or built in more than one place, each test another test of this slice already proves, each test that asserts nothing its AC needs`,
            `builder, only for those tidy-ups, in one commit: one place per rule; a test another proves is removed with slice retire ${dir} <task> "<the test that proves it>"`,
          ]
        : []),
      `on the committed code: green ${quoted(readConfigValue(root, 'check'), 'commands.check')} and ${quoted(readConfigValue(root, 'test'), 'commands.test')} and the fast check${mutation}, each with slice run ${dir} 8 -- "<command>"`,
      reviewed ? `then (orchestrator): slice verdict ${dir} PASS "reviewer: <report>; builder: <what changed>" (or "reviewer: no blocking findings, no tidy-ups"), then slice advance ${dir}` : `then: ${pass}`,
      inOne,
    ],
    9: [`builder: map each AC to its tests, then slice run ${dir} 9 -- ${quoted(readConfigValue(root, 'accept'), 'commands.accept')}${journeysOf(dir, state).length ? `; a passing test titled with ${journeysOf(dir, state).join(' or ')} must show in its output` : ''}`, `then: ${pass}`, inOne],
    10: [`spec-aligner: bring every doc on Touches: in line with the code, in its own commit; then reviewer checks the drift`, `green ${quoted(readConfigValue(root, 'check'), 'commands.check')} and ${quoted(readConfigValue(root, 'test'), 'commands.test')}${webScan}: slice run ${dir} 10 -- "<command>"`, `then (orchestrator): slice verdict ${dir} PASS "reviewer: no blocking findings", then slice advance ${dir}`],
  }
  return (steps[state.stage] ?? []).map((line, index) => `${index ? '      ' : 'next: '}${line}`)
}

export const describe = (state, dir, root) =>
  [
    `slice ${state.slice}: stage ${state.stage}${state.stage in STAGES ? ` (${STAGES[state.stage]})` : ''}, AC ${state.ac ?? '-'}`,
    `cycle ${Math.min(state.cycle + 1, state.cycles.length)}/${state.cycles.length}: ${((cycle) => (cycle ? `${cycle.id} ${cycle.kind} ${testsOf(cycle).map(({ test }) => test).join(', ') || '(one test for the AC)'}` : '-'))(currentCycle(state))}`,
    `done ${state.acsDone.length}/${state.acs.length}: ${state.acsDone.join(', ') || '-'}`,
    `review rounds: ${state.reviewRounds[5] ?? 0}; drift restarts ${state.driftRestarts}`,
    state.blocked ? `BLOCKED: ${state.blocked}` : 'not blocked',
    ...(dir ? nextStep(state, dir, root) : []),
  ].join('\n')
