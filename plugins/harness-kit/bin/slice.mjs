#!/usr/bin/env node
import { runsAsCli } from './config.mjs'
import { CYCLE_STAGES, ORDER, SliceError, STAGES } from './slice-stages.mjs'
import { git } from './slice-repo.mjs'
import { load, slicesUnder } from './slice-state.mjs'
import { choiceProblems, codespaceBuildNote, describeRounds, investProblems, planProblems, stageWorkProblem, taskGroupProblems, testCommandProblems } from './slice-spec.mjs'
import { redactEvidence, run } from './slice-evidence.mjs'
import { handoff, notesFor, unblock } from './slice-handoff.mjs'
import { advance, check, init, restart, retire, stage, syncTasks, verdict } from './slice-steps.mjs'
import { branchState, featureBranchProblem, guard, rangeState, stagedFiles } from './slice-guard.mjs'
import { describe } from './slice-status.mjs'

export { CYCLE_STAGES, ORDER, SliceError, STAGES } from './slice-stages.mjs'
export { globsOverlap, readFastCheck, readLimits, readUiPaths } from './slice-repo.mjs'
export { failingTestExpected, load, waitingForHuman } from './slice-state.mjs'
export { buildRounds, cyclesOf, DEFAULT_SHARED_FILES, investProblems, planProblems, testCommandProblems } from './slice-spec.mjs'
export { redactEvidence, run } from './slice-evidence.mjs'
export { cycleSizeAdvice, taskCountAdvice } from './slice-code.mjs'
export { handoff, notesFor, unblock } from './slice-handoff.mjs'
export { advance, check, init, restart, retire, stage, syncTasks, verdict } from './slice-steps.mjs'
export { branchState, guard, rangeState } from './slice-guard.mjs'
export { nextStep } from './slice-status.mjs'

const USAGE = `usage:
  slice init <dir>                         start a slice (needs Consent in brief.md)
  slice run <dir> <stage> -- <command...>  run a check and record its real exit code as evidence
  slice stage <dir> [note]                 run everything the stage's PASS needs, in order, each recorded; at a builder
                                           stage (2, 4, 6, 7, 9) then record PASS and advance, at 5, 8 and 10 the review follows
  slice verdict <dir> <PASS|NEEDS_FIX|CANNOT_JUDGE> [note]
  slice advance <dir>                      move on after a PASS
  slice sync-tasks <dir>                   apply tasks.md changes to cycles not started yet (new, regrouped, reordered or dropped task IDs, Red ↔ Guard)
  slice handoff <dir> <1|2> "problem: … ask: … done when: …"   send the plan (1) or the cycle's test (2, reopened) back to
                                           its owner, then the same cycle resumes; from 8, 9 or 10, name the finished cycle (T…)
                                           and it reruns as a guard
  slice retire <dir> <task> "<the test that proves the same>"   at stage 8: this task's test may go, another test of its AC stays
  slice unblock <dir> "<human answer>"
  slice restart <dir> "<human answer>"     a blocked slice starts over at stage 1 from tasks.md as it is now and from this commit, on the
                                           human's answer; the earlier verdicts and runs are kept aside in the state
  slice parallel <dir> [...]              the build order of a feature's slices: the slices of one round run at the same time
  slice redact <dir>                       hide secret values kept in earlier evidence
  slice notes <dir>                        earlier rejections and handoffs on the current cycle's subject (cleared when the slice is done)
  slice status <dir>                       the state, then what the next PASS needs and the commands to record it
  slice check [<dir> | --all]              invariants for hooks and CI
  slice plan <dir>                         before consent: INVEST, the files the change brings along, the human gates it reaches
  slice guard [--staged]                   the commit hook: consented slices are started, and the staged files may land now
  slice guard --range <base>..<head>       the same for the files a pull request changes, in CI
  slice stages                             the stage names and order as JSON, for tools that show progress

stages: 1 align, then one cycle per task ID: 2 one-test, 4 implement, 5 review, 6 refactor-tests, 7 refactor-code;
  after the last cycle 8 slice-tidy (a review of the whole slice for duplicates when it has more than one task, the builder's
  tidy, then mutation), 9 acceptance and 10 drift. A Guard or E2E cycle skips 4 and, while a later cycle exists,
  5 to 7 too: the next review covers its test (the slice's last cycle always has one). A Red test that passes at stage 2 becomes
  a Guard on its stage-2 PASS (its own task ID when the cycle's other tests fail). Stage 5 is the cycle's one review:
  NEEDS_FIX goes back to 4 (a Guard or E2E cycle to 2) and reopens the cycle's tests for that round.

what it reads:
  spec.md   **AC-n** lines; header lines Touches:, Feature map:, Prerequisites:, Human gates:, Retires: (<slice> <task> a finished slice no longer keeps; comma-separated, or none)
  tasks.md  under each "### AC-n", one line per test; an AC is usually one task ID, a test per layer it crosses,
            and variations of one rule on one layer are rows of one table test:
              - [ ] T001 Red: \`<test name>\` in \`<test file>\`     new behaviour, a full cycle
              - [ ] T002 Guard: \`<test name>\` in \`<test file>\`   behaviour that exists: passes on its first run, no implement stage
              - [ ] T003 E2E: \`<ID: scenario>\` in \`<e2e file>\`   a feature-map journey, run as a guard after the cycles that build it
            any other task line is refused at stage 1: docs, acceptance and drift are stages, not tasks
  brief.md  Consent: "<the requester's literal words>" (or Consent: see specs/<slice>/brief.md); Operator check: for a human gate;
            in the feature brief, "## Choices": one line per point the request leaves open, the options prepared and the recommended first,
              - <point>: (a) <option> (b) <option> Answer: "<the requester's words>"     (or "- none")

what it refuses (each refusal names the fix):
  stage 2   a Red whose test failed to compile (Red fails at runtime because the behaviour is missing: an assertion,
            a placeholder's not-implemented error, a strict mock rejecting the new call; compile, import and setup errors
            never count), Red runs that miss a cycle test, product code with behaviour on Touches: (signatures with a
            placeholder body only), a Red without a green fast check
  stage 4   a PASS without a green run of each cycle test, or with a changed test (it is locked from its Red run)
  6, 7      a PASS whose note does not name the builder when the stage-5 review listed Tidy-ups
  4, 6, 7   a PASS without a green commands.fast_check, or while a command recorded at the stage still fails at its latest run
  stage 5   a PASS without the reviewer's report (the note names reviewer and holds its findings table or "no blocking findings")
  7, 8, 10  a PASS without green commands.check and commands.test; stage 7 an advance while its product code is uncommitted
  stage 8   a PASS without the reviewer's report on the whole slice (more than one task), with Tidy-ups listed and no builder named,
            or without green fast_check, check, test and commands.mutation runs on the committed code (mutation once a slice;
            not for Guard-only slices or mutation.mode off)
  stage 9   a PASS without green commands.accept; with a journey (Feature map: or an E2E task), without a passing test titled with it
  stage 10  a PASS with a doc on Touches: unchanged, with any check failing, or without green fast_check, check and test runs on the committed code
  commits   outside a slice, anything but specs, docs, setup, paths.harness_source and install files; product source
            (language.product_source) outside stages 2 to 9; a human-gate file without its slice's Operator check
  handoff   from stage 4 on, while your own change for the cycle is still in the tree (restore it first)
  always    a configured command that did not really run (only && chains of just, source, cd and export count),
            review rounds or handoffs of one artefact past limits.review_rounds, drift restarts past limits.drift_restarts, a state file edited by hand,
            a consent that does not quote the requester, a feature brief without "## Choices" (slice plan) or with a choice nobody answered (slice init), a finished cycle's test that is gone (this slice's or a done slice's)
  advice    past limits.tasks_per_ac or limits.tasks_per_slice (at the end of align), a cycle past limits.cycle_files or
            limits.cycle_lines (at the end of implement): split the task or give the reason in plan.md`

export const main = (argv, root = '.') => {
  const [command, dir, ...rest] = argv
  switch (command) {
    case 'help':
    case '--help':
    case '-h':
      return USAGE
    case 'stages':
      return JSON.stringify({ STAGES, ORDER, CYCLE_STAGES })
    case 'init': {
      const onDefault = featureBranchProblem(root, dir)
      if (onDefault) throw new SliceError(onDefault, 5)
      return describe(init(dir), dir, root)
    }
    case 'run': {
      const separator = rest.indexOf('--')
      if (separator !== 1) throw new SliceError('usage: slice run <dir> <stage> -- <command...>')
      const { exit, output } = run(dir, rest[0], rest.slice(2).join(' '), { cwd: root })
      process.stdout.write(output)
      if (exit !== 0) process.exitCode = exit
      return `recorded exit ${exit}`
    }
    case 'stage': {
      const { lines, state, passed } = stage(dir, rest.join(' '), root)
      return [...lines, ...(passed ? [] : ['the runs are recorded; this stage passes on its review (slice verdict)']), describe(state, dir, root)].join('\n')
    }
    case 'verdict':
      return describe(verdict(dir, rest[0], rest.slice(1).join(' '), root), dir, root)
    case 'advance':
      return describe(advance(dir), dir, root)
    case 'retire':
      return describe(retire(dir, rest[0], rest.slice(1).join(' ')), dir, root)
    case 'sync-tasks':
      return describe(syncTasks(dir), dir, root)
    case 'handoff':
      return describe(handoff(dir, rest[0], rest.slice(1).join(' '), root), dir, root)
    case 'unblock':
      return describe(unblock(dir, rest.join(' ')), dir, root)
    case 'restart':
      return describe(restart(dir, rest.join(' ')), dir, root)
    case 'parallel':
      return describeRounds([dir, ...rest], root)
    case 'redact':
      return describe(redactEvidence(dir), dir, root)
    case 'notes':
      return notesFor(dir).map((note) => `${note.at} stage ${note.stage} ${note.cycle} ${note.kind}: ${note.text}`).join('\n') || 'no earlier notes on this subject'
    case 'status':
      return describe(load(dir), dir, root)
    case 'guard': {
      const problems = guard(root, dir === '--range' ? rangeState(root, rest[0]) : { staged: dir === '--staged' ? stagedFiles(root) : [], ...branchState(root) })
      if (problems.length) throw new SliceError(`the loop is not being followed:\n- ${problems.join('\n- ')}`, 7)
      return '✓ the work is inside the loop'
    }
    case 'plan': {
      const problems = [featureBranchProblem(root, dir), ...investProblems(dir), ...choiceProblems(dir), ...planProblems(dir), ...testCommandProblems(dir), stageWorkProblem(dir), ...taskGroupProblems(dir)].filter(Boolean)
      if (problems.length) throw new SliceError(`Fix the plan before asking for consent:\n- ${problems.join('\n- ')}`, 5)
      return `✓ the plan names everything the change brings along and every human gate it reaches${codespaceBuildNote(dir)}`
    }
    case 'check': {
      const dirs = dir === '--all' || !dir ? slicesUnder(root) : [dir]
      const problems = dirs.flatMap((one) => check(one).map((problem) => `${one}: ${problem}`))
      if (problems.length) throw new SliceError(problems.join('\n'), 5)
      return `✓ ${dirs.length} slice(s) consistent`
    }
    default:
      throw new SliceError(USAGE)
  }
}

export const SELF_FIX =
  'This refusal is yours to fix: do what it says and run the step again. A refusal is never a question for a human; ask one only when the slice is blocked or at a gate (plan, merge, a human_gates path, a business rule).'

export const refusalText = (error) => (/ask a human/.test(error.message) ? `slice: ${error.message}` : `slice: ${error.message}\nslice: ${SELF_FIX}`)

export const repositoryRoot = (cwd = '.') => {
  const top = git(cwd, ['rev-parse', '--show-toplevel'])
  return top.status === 0 ? top.stdout.trim() : cwd
}

if (runsAsCli(import.meta.url)) {
  try {
    console.log(main(process.argv.slice(2), repositoryRoot()))
  } catch (error) {
    console.error(error instanceof SliceError ? refusalText(error) : `slice: ${error.message}`)
    process.exitCode = error instanceof SliceError ? error.exitCode : 1
  }
}
