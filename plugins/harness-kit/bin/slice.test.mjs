import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, it } from 'node:test'
import { waitingForHuman } from './slice-state.mjs'
import { advance, repositoryRoot, branchState, rangeState, failingTestExpected, nextStep, check, retire, cycleSizeAdvice, taskCountAdvice, globsOverlap, guard, notesFor, redactEvidence, handoff, init, investProblems, buildRounds, planProblems, load, readUiPaths, refusalText, restart, run, SliceError, SELF_FIX, stage, syncTasks, testCommandProblems, unblock, verdict } from './slice.mjs'
import { save } from './slice-state.mjs'
import { cycleTestCommands, missingTestOne, readConfigValue, readFastCheck } from './slice-repo.mjs'
import { describe as describeSlice } from './slice-status.mjs'
import { choiceProblems, codespaceBuildNote, describeRounds } from './slice-spec.mjs'
import { featureBranchProblem, stagedFiles } from './slice-guard.mjs'

const fakeExec = (status, output = '') => () => ({ status, stdout: output, stderr: '' })

const commitAll = (root, message) => {
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', message]]) spawnSync('git', args, { cwd: root })
}

const SCRIPT = '{js,jsx,ts,tsx,mjs,cjs,mts,cts}'

const LANGUAGE = {
  product_source: ['**/*.kt', `**/*.${SCRIPT}`],
  not_production: ['**/*Test.kt', `**/*.{test,spec,stories}.${SCRIPT}`, '**/*.d.ts'],
  branch_operators: { '**/*.kt': ['\\?:'], [`**/*.${SCRIPT}`]: ['\\s\\?\\s', '\\?\\?'] },
  compile_failures: ['compile\\w*Kotlin FAILED', 'error TS\\d+', 'Unresolved reference', 'Failed to resolve import'],
  placeholders: ['\\bTODO\\('],
  progress_lines: ['^> Task (?!.*FAILED$)'],
  behaviour: {
    '**/*.kt': ['\\)\\s*(:[^={]+)?=(?!>)\\s*\\S'],
    '**/*.{ts,tsx,js,mjs}': [
      String.raw`^(?!\s*(export\s+)?(declare\s+)?type\s)(?!.*:\s*\([^()]*\)\s*=>).*=>\s*(?!\{|throw\b|(void|never|unknown|any|string|number|boolean|undefined|null|Promise)\b)\S`,
      String.raw`=>\s*$`,
    ],
  },
}

const writeRules = (root, rules = {}) => {
  mkdirSync(join(root, '.harness'), { recursive: true })
  writeFileSync(join(root, '.harness', 'code-rules.json'), JSON.stringify({ language: LANGUAGE, ...rules }))
}

const newSlice = ({
  consent = '## Choices\n- none\n\nConsent: "yes"',
  value = 'Value: people keep track of their work',
  prerequisites = 'Prerequisites: none',
  acs = ['AC-1', 'AC-2'],
  criterion = 'Given … When … Then …',
} = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'slice-'))
  const dir = join(root, 'specs', '002-x')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'spec.md'), [prerequisites, ...acs.map((ac) => `- **${ac}** ${criterion}`)].join('\n'))
  writeFileSync(join(dir, 'brief.md'), `# Brief\n\n${value}\n\n${consent}\n`)
  writeRules(root)
  return { root, dir }
}

const OTHER_PACKAGE = "product:\n  roots:\n    api: backend\ncommands:\n  test_one:\n    api: cd backend && ./gradlew test --tests '{test}'\n"

const cycleTestOf = (dir) => {
  const state = load(dir)
  return state.cycles[state.cycle]?.test ?? 'check'
}

const REVIEWERS = { 5: ['reviewer'], 8: ['reviewer'], 10: ['reviewer'] }

const reviewReport = (dir) => (REVIEWERS[load(dir).stage] ?? []).map((reviewer) => `${reviewer}: no blocking findings`).join('; ')

const passRedWithFastCheck = (dir, root) => {
  run(dir, 2, 'just quick-check', { exec: fakeExec(0, 'ok') })
  passStage(dir, root, 1)
}

const tidyCommands = (root) => {
  const mutation = readConfigValue(root, 'mode', 'mutation') !== 'off' ? readConfigValue(root, 'mutation') : null
  return [readFastCheck(root), readConfigValue(root, 'check'), readConfigValue(root, 'test'), mutation].filter(Boolean)
}

const passSliceTidy = (dir, root) => {
  if (load(dir).stage !== 8) return
  for (const command of tidyCommands(root)) run(dir, 8, command, { cwd: root, exec: fakeExec(0, 'ok') })
  verdict(dir, 'PASS', reviewReport(dir), root)
  advance(dir)
}

const passStage = (dir, root, exit) => {
  const test = cycleTestOf(dir)
  if (exit !== undefined) run(dir, load(dir).stage, `test '${test}'`, { exec: fakeExec(exit, exit ? `${test}: AssertionError: expected 1` : 'ok') })
  verdict(dir, 'PASS', reviewReport(dir), root)
  advance(dir)
  passSliceTidy(dir, root)
}

describe('slice', () => {
  let root
  let dir

  beforeEach(() => {
    ;({ root, dir } = newSlice())
  })

  it('refuses to start without the requester consent', () => {
    const blank = newSlice({ consent: 'Consent:' })


    const actual = () => init(blank.dir)


    assert.throws(actual, (error) => error instanceof SliceError && /Consent/.test(error.message))
  })

  describe('the requester chooses what the request leaves open', () => {
    const withChoices = (lines) => newSlice({ consent: `## Choices\n${lines}\n\nConsent: "yes"` })
    const OPEN = '- when saving fails: (a) keep what was typed and say so (b) go back to the list'

    it('refuses a plan whose brief has no Choices, so open points are never settled silently', () => {
      const silent = newSlice({ consent: 'Consent: "yes"' })


      const actual = choiceProblems(silent.dir)


      assert.match(actual.join('\n'), /brief.md needs "## Choices"/)
    })

    it('accepts a brief that says the request left nothing open', () => {
      const settled = withChoices('- none')


      const actual = choiceProblems(settled.dir, { answered: true })


      assert.deepEqual(actual, [])
    })

    it('refuses a choice that comes without prepared options, so the requester picks instead of writing', () => {
      const bare = withChoices('- what happens when saving fails?')


      const actual = choiceProblems(bare.dir)


      assert.match(actual.join('\n'), /Choice "what happens when saving fails\?" offers no options/)
    })

    it('lets the plan pass before the requester answered, because they answer with the consent', () => {
      const asked = withChoices(OPEN)


      const actual = choiceProblems(asked.dir)


      assert.deepEqual(actual, [])
    })

    it('refuses to start while a choice has no answer in the requester words', () => {
      const asked = withChoices(OPEN)


      const actual = () => init(asked.dir)


      assert.throws(actual, (error) => error instanceof SliceError && /Choice "when saving fails" has no answer/.test(error.message))
    })

    it('refuses an answer left as the template placeholder', () => {
      const asked = withChoices(`${OPEN} Answer: "<their words>"`)


      const actual = () => init(asked.dir)


      assert.throws(actual, (error) => error instanceof SliceError && /has no answer/.test(error.message))
    })

    it('starts once every choice carries the requester answer', () => {
      const answered = withChoices(`${OPEN} Answer: "a"`)


      const actual = init(answered.dir)


      assert.equal(actual.stage, 1)
    })

    it('reads the choices of a later slice from the feature brief it points at', () => {
      const feature = newSlice({ consent: `## Slices\n- specs/002-x\n- specs/003-y\n\n## Choices\n${OPEN}\n\nConsent: "yes"` })
      const later = join(feature.root, 'specs', '003-y')
      mkdirSync(later, { recursive: true })
      writeFileSync(join(later, 'spec.md'), 'Prerequisites: specs/002-x\n- **AC-1** Given … When … Then …')
      writeFileSync(join(later, 'brief.md'), '# Brief\n\nValue: people filter their list\n\nConsent: see specs/002-x/brief.md\n')


      const actual = choiceProblems(later, { answered: true })


      assert.match(actual.join('\n'), /Choice "when saving fails" has no answer/)
    })
  })

  describe('one consent for a feature of several slices', () => {
    const sliceOfFeature = (root, name, consent) => {
      const sliceDir = join(root, 'specs', name)
      mkdirSync(sliceDir, { recursive: true })
      writeFileSync(join(sliceDir, 'spec.md'), 'Prerequisites: specs/002-x\n- **AC-1** Given … When … Then …')
      writeFileSync(join(sliceDir, 'brief.md'), `# Brief\n\nValue: people filter their list\n\n${consent}\n`)
      return sliceDir
    }

    it('starts a later slice on the consent of the feature brief that lists it', () => {
      writeFileSync(join(dir, 'brief.md'), '# Brief\n\nValue: people keep track\n\n## Slices\n- specs/002-x\n- specs/003-y\n\n## Choices\n- none\n\nConsent: "yes"\n')
      const later = sliceOfFeature(root, '003-y', 'Consent: see specs/002-x/brief.md')


      const actual = init(later)


      assert.equal(actual.stage, 1)
    })

    it('refuses a slice the consented feature brief does not list, so the requester agreed to every slice that runs', () => {
      writeFileSync(join(dir, 'brief.md'), '# Brief\n\nValue: people keep track\n\n## Slices\n- specs/002-x\n\n## Choices\n- none\n\nConsent: "yes"\n')
      const unlisted = sliceOfFeature(root, '004-z', 'Consent: see specs/002-x/brief.md')


      const actual = () => init(unlisted)


      assert.throws(actual, (error) => error instanceof SliceError && /"## Slices" does not list specs\/004-z/.test(error.message))
    })

    it('refuses a pointer to a feature brief without consent of its own', () => {
      writeFileSync(join(dir, 'brief.md'), '# Brief\n\nValue: people keep track\n\n## Slices\n- specs/003-y\n\nConsent:\n')
      const later = sliceOfFeature(root, '003-y', 'Consent: see specs/002-x/brief.md')


      const actual = () => init(later)


      assert.throws(actual, (error) => error instanceof SliceError && /Consent/.test(error.message))
    })
  })

  it('refuses a consent that does not quote the requester, so a bare "yes" written by the agent is not enough', () => {
    const unquoted = newSlice({ consent: 'Consent: yes' })


    const actual = () => init(unquoted.dir)


    assert.throws(actual, (error) => error instanceof SliceError && /literal words in quotes/.test(error.message))
  })

  describe('refactor and drift record the full checks', () => {
    const withCommands = () => {
      mkdirSync(join(root, '.harness'), { recursive: true })
      writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  check: just lint\n  test: just test-backend test-frontend\n  accept: just test-e2e\n')
      writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
      init(dir)
      passStage(dir, root)
      for (const exit of [1, 0, undefined, 0]) passStage(dir, root, exit)
    }

    it('refuses a refactor PASS until commands.check and commands.test ran green, so a refactor cannot break them unseen', () => {
      withCommands()
      run(dir, 7, 'just lint', { exec: fakeExec(0, 'ok') })


      const actual = () => verdict(dir, 'PASS', '', root)


      assert.throws(actual, /commands.test/)
    })

    it('refuses a refactor PASS until commands.check ran green', () => {
      withCommands()
      run(dir, 7, 'just test-backend test-frontend', { exec: fakeExec(0, 'ok') })


      const actual = () => verdict(dir, 'PASS', '', root)


      assert.throws(actual, /commands.check/)
    })

    it('refuses the drift PASS until commands.check and commands.test ran green', () => {
      withCommands()
      run(dir, 7, 'just lint', { exec: fakeExec(0, 'ok') })
      run(dir, 7, 'just test-backend test-frontend', { exec: fakeExec(0, 'ok') })
      verdict(dir, 'PASS', '', root)
      advance(dir)
      passSliceTidy(dir, root)
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, 'ok') })
      verdict(dir, 'PASS', '', root)
      advance(dir)
      run(dir, 10, 'just test-backend test-frontend', { exec: fakeExec(0, 'ok') })


      const actual = () => verdict(dir, 'PASS', 'reviewer: no blocking findings', root)


      assert.throws(actual, /commands.check/)
    })
  })

  it('counts a run as the cycle test only when it is commands.test_one for that test, so a command that merely names it proves nothing', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), "commands:\n  test_one:\n    backend: run-one '{test}'\n")
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `backend/A.kt`\n')
    init(dir)
    passStage(dir, root)
    const test = cycleTestOf(dir)
    run(dir, 2, `true "${test}"`, { exec: fakeExec(0, test) })
    run(dir, 2, `run-one '${test}'`, { exec: fakeExec(1, `${test}: AssertionError`) })


    const actual = load(dir).evidence.map((item) => item.targetsCycleTest)


    assert.deepEqual(actual, [false, true])
  })

  it('counts only the test_one command of the package that holds the test, so another package\'s failing command is no Red', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(root, '.harness', 'config.yml'), "product:\n  roots:\n    api: backend\n    web: frontend\ncommands:\n  test_one:\n    api: run-api '{test}'\n    web: run-web '{test}'\n")
    mkdirSync(join(root, 'frontend', 'src'), { recursive: true })
    writeFileSync(join(root, 'frontend', 'src', 'A.test.ts'), "it('a')")
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.test.ts`\n')
    init(dir)
    passStage(dir, root)
    run(dir, 2, "run-api 'a'", { exec: fakeExec(1, 'a: AssertionError') })
    run(dir, 2, "run-web 'a'", { exec: fakeExec(1, 'a: AssertionError') })


    const actual = load(dir).evidence.map((item) => item.targetsCycleTest)


    assert.deepEqual(actual, [false, true])
  })

  it('refuses the stage-1 PASS while a test task sits in no package of commands.test_one, so Red never meets a command that cannot run it', () => {
    writeFileSync(join(root, '.harness', 'config.yml'), OTHER_PACKAGE)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `greets` in `scripts/greet.test.mjs`\n')
    init(dir)


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /commands\.test_one\.scripts is missing/.test(error.message))
  })

  it('refuses the stage-1 PASS while tasks.md leaves an AC without a test line, so no AC is accepted untested', () => {
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `ATest.kt`\n')
    init(dir)


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /AC-2 has no test line/.test(error.message))
  })

  it('starts at stage 1 with the acceptance criteria from spec.md', () => {
    const actual = init(dir)


    assert.equal(actual.stage, 1)
    assert.deepEqual(actual.acs, ['AC-1', 'AC-2'])
  })

  it('rejects a PASS at stage 2 when the new test failed to compile', () => {
    init(dir)
    passStage(dir, root)
    run(dir, 2, 'test', { exec: fakeExec(1, 'e: Unresolved reference: list\n> Task :compileTestKotlin FAILED') })


    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /not Red/)
  })

  describe('product code the test author adds at stage 2', () => {
    const atRed = () => {
      init(dir)
      passStage(dir, root)
      for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'base']]) spawnSync('git', args, { cwd: root })
    }
    const recordRed = () => run(dir, 2, 'test', { exec: fakeExec(1, 'kotlin.NotImplementedError: An operation is not implemented.') })

    it('accepts a new signature whose body is only a placeholder', () => {
      atRed()
      writeFileSync(join(root, 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int = TODO()\n}\n')
      writeFileSync(join(root, 'counter.ts'), "export const count = (owner: string): number => {\n  throw new Error('not implemented')\n}\n")
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('refuses a stage-2 PASS when the product code it adds has behaviour', () => {
      atRed()
      writeFileSync(join(root, 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int {\n        if (owner.isEmpty()) return 0\n        return 1\n    }\n}\n')
      recordRed()


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, (error) => error instanceof SliceError && /placeholder/.test(error.message) && /Counter\.kt:3/.test(error.message))
    })

    it('lets build files through at stage 2, because a module or a dependency is not a signature', () => {
      atRed()
      writeFileSync(join(root, 'build.gradle.kts'), 'if (true) { dependencies { testImplementation("x:y:1") } }\n')
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('accepts an optional property in a TypeScript signature, because `?:` there is a type, not a branch', () => {
      atRed()
      writeFileSync(join(root, 'label.ts'), "export type LabelProps = { tone?: string }\nexport const label = (props: LabelProps): string => {\n  throw new Error('not implemented')\n}\n")
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('refuses a TypeScript conditional expression at stage 2', () => {
      atRed()
      writeFileSync(join(root, 'label.ts'), "export const label = (on: boolean): string => (on ? 'on' : 'off')\n")
      recordRed()


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, (error) => error instanceof SliceError && /label\.ts:1/.test(error.message))
    })

    it('still refuses the Kotlin elvis operator at stage 2, because there it is a branch', () => {
      atRed()
      writeFileSync(join(root, 'Name.kt'), 'fun name(owner: String?): String = owner ?: ""\n')
      recordRed()


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, (error) => error instanceof SliceError && /Name\.kt:1/.test(error.message))
    })

    it('finds no product code when code-rules.json names no language, because the repository says what product code is', () => {
      atRed()
      writeRules(root, { language: {} })
      writeFileSync(join(root, 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int {\n        if (owner.isEmpty()) return 0\n        return 1\n    }\n}\n')
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('accepts a body that returns a placeholder the language data names', () => {
      atRed()
      writeFileSync(join(root, 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int {\n        return TODO()\n    }\n}\n')
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('refuses a returned call that the language data does not name as a placeholder', () => {
      atRed()
      writeRules(root, { language: { ...LANGUAGE, placeholders: [] } })
      writeFileSync(join(root, 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int {\n        return TODO()\n    }\n}\n')
      recordRed()


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, (error) => error instanceof SliceError && /Counter\.kt:3/.test(error.message))
    })

    for (const [name, body] of [
      ['a placeholder that sits only in a comment', '        return owner.length // TODO() later\n'],
      ['an expression body the language data names as behaviour', ''],
    ]) {
      it(`refuses ${name}`, () => {
        atRed()
        const code = body ? `class Counter {\n    fun count(owner: String): Int {\n${body}    }\n}\n` : 'class Counter {\n    fun count(owner: String): Int = owner.length\n}\n'
        writeFileSync(join(root, 'Counter.kt'), code)
        recordRed()


        const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


        assert.throws(actual, (error) => error instanceof SliceError && /Counter\.kt:\d/.test(error.message))
      })
    }

    it('accepts an expression body that is the placeholder', () => {
      atRed()
      writeFileSync(join(root, 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int = TODO()\n}\n')
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    for (const [name, file, code] of [
      ['a TypeScript arrow with an expression body', 'double.ts', 'export const double = (x: number): number => x * 2\n'],
      ['an arrow that returns JSX', 'Hello.tsx', 'export const Hello = () => <p>hi</p>\n'],
      ['an arrow whose expression body starts on the next line', 'total.mjs', 'export const total = (items) =>\n  items.length\n'],
      ['a Kotlin expression body with a declared type', 'Total.kt', 'fun total(items: List<Int>): Int = items.sum()\n'],
    ]) {
      it(`refuses ${name} at stage 2`, () => {
        atRed()
        writeFileSync(join(root, file), code)
        recordRed()


        const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


        assert.throws(actual, (error) => error instanceof SliceError && error.message.includes(`${file}:1`))
      })
    }

    it('accepts placeholder arrows and function types, because they hold no behaviour', () => {
      atRed()
      writeRules(root, { language: { ...LANGUAGE, placeholders: [...LANGUAGE.placeholders, '\\bnotImplemented\\('] } })
      writeFileSync(
        join(root, 'tasks.ts'),
        [
          "export const add = (title: string): void => { throw new Error('not implemented') }",
          'export const remove = (id: string): void => notImplemented()',
          'export type Visit = (item: string) => void',
          'export const each = (',
          '  visit: (item: string) => void,',
          '): Promise<void> => {',
          "  throw new Error('not implemented')",
          '}',
          '',
        ].join('\n'),
      )
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('leaves generated type declarations alone, because nobody writes their body', () => {
      atRed()
      mkdirSync(join(root, 'src', 'api'), { recursive: true })
      writeFileSync(join(root, 'src', 'api', 'schema.d.ts'), "export interface paths {\n  '/api/health': { get: { responses: { 200: { status?: string } } } }\n}\n")
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('leaves test support named in code-rules.json to the test author', () => {
      atRed()
      writeRules(root, { test_support: ['web/src/test-support/**'] })
      mkdirSync(join(root, 'web', 'src', 'test-support'), { recursive: true })
      writeFileSync(join(root, 'web', 'src', 'test-support', 'renderPage.tsx'), 'export const renderPage = (page: string) => {\n  if (page) return page\n  return null\n}\n')
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('leaves e2e page objects and mocks to the test author, because they are test code wherever they live', () => {
      atRed()
      mkdirSync(join(root, 'e2e', 'page-objects'), { recursive: true })
      writeFileSync(join(root, 'e2e', 'page-objects', 'home.page.object.ts'), 'export const home = (visible: boolean) => {\n  if (visible) return true\n  return false\n}\n')
      mkdirSync(join(root, 'web', 'src', 'mocks'), { recursive: true })
      writeFileSync(join(root, 'web', 'src', 'mocks', 'handlers.ts'), "export const handlers = () => {\n  return [{ status: 'UP' }]\n}\n")
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('follows a renamed file instead of failing on it', () => {
      writeFileSync(join(root, 'Label.kt'), 'class Label {\n    fun text(): String = TODO()\n}\n')
      commitAll(root, 'base')
      init(dir)
      passStage(dir, root)
      spawnSync('git', ['mv', 'Label.kt', 'Badge.kt'], { cwd: root })
      commitAll(root, 'rename')
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('leaves the files of a parallel slice in progress to that slice', () => {
      writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\nTouches: web/src\n- **AC-1** Given … When … Then …\n')
      const other = join(root, 'specs', '003-y')
      mkdirSync(other, { recursive: true })
      writeFileSync(join(other, 'spec.md'), 'Prerequisites: none\nTouches: api\n- **AC-1** Given … When … Then …\n')
      writeFileSync(join(other, 'brief.md'), '# Brief\n\nValue: people keep track of their work\n\n## Choices\n- none\n\nConsent: "yes"\n')
      commitAll(root, 'base')
      init(other)
      passStage(other, root)
      passStage(other, root, 1)
      init(dir)
      passStage(dir, root)
      mkdirSync(join(root, 'api'), { recursive: true })
      writeFileSync(join(root, 'api', 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int {\n        if (owner.isEmpty()) return 0\n        return 1\n    }\n}\n')
      recordRed()


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('still checks product files outside the slice that no other slice is working on', () => {
      writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\nTouches: web/src\n- **AC-1** Given … When … Then …\n')
      commitAll(root, 'base')
      init(dir)
      passStage(dir, root)
      writeFileSync(join(root, 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int {\n        if (owner.isEmpty()) return 0\n        return 1\n    }\n}\n')
      recordRed()


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, (error) => error instanceof SliceError && /Counter\.kt:3/.test(error.message))
    })

    it('compares against the commit the cycle started from, so committing behaviour does not hide it', () => {
      commitAll(root, 'base')
      init(dir)
      passStage(dir, root)
      writeFileSync(join(root, 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int {\n        if (owner.isEmpty()) return 0\n        return 1\n    }\n}\n')
      commitAll(root, 'early implementation')
      recordRed()


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, (error) => error instanceof SliceError && /Counter\.kt:3/.test(error.message))
    })
  })

  it('takes a compile failure that only the language data names as Red when code-rules.json names no language', () => {
    writeRules(root, { language: {} })
    init(dir)
    passStage(dir, root)
    run(dir, 2, 'test', { exec: fakeExec(1, '> Task :compileTestKotlin FAILED') })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('still refuses the compile failures every language reports, without language data', () => {
    writeRules(root, { language: {} })
    init(dir)
    passStage(dir, root)
    run(dir, 2, 'test', { exec: fakeExec(1, 'Compilation failed; see the compiler error output for details.') })


    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /not Red/)
  })

  it('points a test that does not compile to a placeholder signature', () => {
    init(dir)
    passStage(dir, root)
    run(dir, 2, 'test', { exec: fakeExec(1, 'e: Unresolved reference: list\n> Task :compileTestKotlin FAILED') })


    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /placeholder body/)
  })

  it('accepts Red when the test fails at runtime', () => {
    init(dir)
    passStage(dir, root)
    run(dir, 2, 'test', { exec: fakeExec(1, 'AssertionError: expected 1 but was 3') })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('rejects a PASS at stage 4 without a green run', () => {
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)


    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /needs a passing run/)
  })

  it('refuses a PASS while a command recorded at this stage still fails, even if another command passed', () => {
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)
    passStage(dir, root, 0)
    passStage(dir, root)
    run(dir, 6, `test '${cycleTestOf(dir)}'`, { exec: fakeExec(1, 'AssertionError: expected 1') })
    run(dir, 6, 'just quick-check', { exec: fakeExec(0, 'ok') })


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /still fail/.test(error.message) && /test '/.test(error.message))
  })

  it('ignores a mistyped command that no configured check or cycle test names, so one typo cannot block a slice forever', () => {
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  fast_check: just quick-check\n')
    init(dir)
    passStage(dir, root)
    passRedWithFastCheck(dir, root)
    run(dir, 4, 'just quick-check0', { exec: fakeExec(1, 'error: justfile does not contain recipe `quick-check0`') })
    run(dir, 4, `test '${cycleTestOf(dir)}'`, { exec: fakeExec(0, 'ok') })
    run(dir, 4, 'just quick-check', { exec: fakeExec(0, 'ok') })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('lets a later green run of the cycle test replace a broken command that also named it', () => {
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  fast_check: just quick-check\n')
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    passRedWithFastCheck(dir, root)
    run(dir, 4, `test ${cycleTestOf(dir)}'s broken quoting`, { exec: fakeExec(2, 'syntax error: unexpected end of file') })
    run(dir, 4, `test '${cycleTestOf(dir)}'`, { exec: fakeExec(0, 'ok') })
    run(dir, 4, 'just quick-check', { exec: fakeExec(0, 'ok') })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('still refuses the PASS while the cycle test fails at its latest run, whatever command ran it', () => {
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  fast_check: just quick-check\n')
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    passRedWithFastCheck(dir, root)
    run(dir, 4, `test '${cycleTestOf(dir)}'`, { exec: fakeExec(0, 'ok') })
    run(dir, 4, `node --test '${cycleTestOf(dir)}'`, { exec: fakeExec(1, 'AssertionError: expected 1') })
    run(dir, 4, 'just quick-check', { exec: fakeExec(0, 'ok') })


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, /the cycle test: `node --test/)
  })

  it('still refuses the PASS while a configured check fails at its latest run', () => {
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  fast_check: just quick-check\n')
    init(dir)
    passStage(dir, root)
    passRedWithFastCheck(dir, root)
    run(dir, 4, 'just quick-check', { exec: fakeExec(0, 'ok') })
    run(dir, 4, `test '${cycleTestOf(dir)}'`, { exec: fakeExec(0, 'ok') })
    run(dir, 4, 'just quick-check', { exec: fakeExec(1, 'lint error') })


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, /still fail at their latest run: `just quick-check` \(exit 1\)/)
  })

  it('accepts the PASS once the failing command ran green again', () => {
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)
    passStage(dir, root, 0)
    passStage(dir, root)
    run(dir, 6, `test '${cycleTestOf(dir)}'`, { exec: fakeExec(1, 'AssertionError: expected 1') })
    run(dir, 6, `test '${cycleTestOf(dir)}'`, { exec: fakeExec(0, 'ok') })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('sends review findings back to implementation and blocks after the round limit', () => {
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)
    passStage(dir, root, 0)
    verdict(dir, 'NEEDS_FIX', 'tautology', root)
    passStage(dir, root, 0)
    verdict(dir, 'NEEDS_FIX', 'still tautology', root)
    passStage(dir, root, 0)


    assert.throws(() => verdict(dir, 'NEEDS_FIX', 'again', root), (error) => error.exitCode === 3)
    assert.match(load(dir).blocked, /ask a human/)
  })

  it('starts a blocked slice over from tasks.md and this commit on the human answer, keeping the earlier record aside', () => {
    init(dir)
    passStage(dir, root)
    verdict(dir, 'CANNOT_JUDGE', 'the record went wrong', root)
    const before = load(dir)


    const actual = restart(dir, 'start over, test first')


    assert.deepEqual(
      [actual.stage, actual.cycle, actual.blocked, actual.evidence, actual.verdicts.map(({ value, note }) => [value, note]), actual.restarts[0].verdicts.length],
      [1, -1, null, [], [['HUMAN', 'restart: start over, test first']], before.verdicts.length],
    )
    assert.deepEqual(check(dir), [])
  })

  it('counts the PASS verdicts kept aside by a restart, so the tasks ticked before it do not fail the check', () => {
    init(dir)
    passStage(dir, root)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [x] T001 Red: `a` in `ATest.kt`\n### AC-2\n- [ ] T002 Red: `b` in `BTest.kt`\n')
    verdict(dir, 'CANNOT_JUDGE', 'the record went wrong', root)
    restart(dir, 'start over, test first')


    const actual = check(dir)


    assert.doesNotMatch(actual.join('\n'), /ticked tasks/)
  })

  it('restarts only a blocked slice, and only with the answer', () => {
    init(dir)

    assert.throws(() => restart(dir, 'again'), (error) => error instanceof SliceError && /Only a blocked slice restarts/.test(error.message))
    verdict(dir, 'CANNOT_JUDGE', 'unknown', root)
    assert.throws(() => restart(dir, ''), (error) => error instanceof SliceError && /Record the human answer/.test(error.message))
  })

  it('continues after a human answers a block', () => {
    init(dir)
    verdict(dir, 'CANNOT_JUDGE', 'business rule unknown', root)


    const actual = unblock(dir, 'empty status means all')


    assert.equal(actual.blocked, null)
  })

  it('walks every AC through stages 2-7, then acceptance and drift, to done', () => {
    init(dir)
    passStage(dir, root)
    for (const _ac of ['AC-1', 'AC-2']) {
      passStage(dir, root, 1)
      passStage(dir, root, 0)
      passStage(dir, root)
      passStage(dir, root, 0)
      passStage(dir, root, 0)
    }
    passStage(dir, root, 0)


    passStage(dir, root)


    assert.equal(load(dir).stage, 'done')
    assert.deepEqual(check(dir), [])
  })

  it('runs one cycle per test task and keeps the AC open until all of its tests are done', () => {
    writeFileSync(
      join(dir, 'tasks.md'),
      '### AC-1\n- [ ] T001 Red: `controller passes status` in `C.kt`\n- [ ] T002 Red: `repository filters` in `R.kt`\n### AC-2\n- [ ] T003 Red: `bad status` in `C.kt`\n',
    )
    init(dir)
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)


    const actual = load(dir)


    assert.equal(actual.ac, 'AC-1')
    assert.equal(actual.cycles[actual.cycle].test, 'repository filters')
    assert.deepEqual(actual.acsDone, [])
  })

  it('builds the cycles from the tasks.md written at stage 1, so Red needs the planned test and not any failing command', () => {
    init(dir)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `adds a task` in `ATest.kt`\n### AC-2\n- [ ] T002 Red: `bad status` in `BTest.kt`\n')
    verdict(dir, 'PASS', reviewReport(dir), root)


    const actual = advance(dir)


    assert.deepEqual(actual.cycles.map((cycle) => cycle.id), ['T001', 'T002'])
    assert.equal(actual.cycles[actual.cycle].test, 'adds a task')
  })

  it('refuses to leave the refactor while its production change is uncommitted, so the next cycle at stage 2 never has to commit it', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `ATest.kt`\n')
    writeFileSync(join(root, 'ATest.kt'), 'a')
    commitAll(root, 'base')
    init(dir)
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0]) passStage(dir, root, exit)
    writeFileSync(join(root, 'App.kt'), 'fun app(ready: Boolean) = if (ready) 1 else 0\n')
    run(dir, 7, "test 'a'", { exec: fakeExec(0, 'ok') })
    verdict(dir, 'PASS', reviewReport(dir), root)


    const actual = () => advance(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /Commit the refactor first: git add App\.kt && git commit/.test(error.message))
  })

  it('refuses to leave implementation when the reviewed test was changed, so a test is never bent to pass', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `ATest.kt`\n')
    writeFileSync(join(root, 'ATest.kt'), 'a')
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)
    writeFileSync(join(root, 'ATest.kt'), 'assert true')
    run(dir, 4, "test 'a'", { exec: fakeExec(0, 'ok') })
    verdict(dir, 'PASS', reviewReport(dir), root)


    const actual = () => advance(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /changed after its Red run/.test(error.message))
  })

  it('goes from Red straight to implementation, so the test and the code are reviewed together once', () => {
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)


    const actual = load(dir).stage


    assert.equal(actual, 4)
  })

  it('reopens the test for the fix round when the review finds a test problem, and locks it again before the next review', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `ATest.kt`\n')
    writeFileSync(join(root, 'ATest.kt'), 'a')
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)
    passStage(dir, root, 0)
    verdict(dir, 'NEEDS_FIX', 'reviewer: the test names no rule', root)
    writeFileSync(join(root, 'ATest.kt'), 'a, names the rule')
    passStage(dir, root, 0)
    writeFileSync(join(root, 'ATest.kt'), 'a, bent to pass')
    verdict(dir, 'PASS', reviewReport(dir), root)


    const actual = () => advance(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /changed after its Red run/.test(error.message))
  })

  it('reviews a guard test once and sends its findings back to the test author, since a guard has no implementation', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Guard: `already handled` in `C.kt`\n')
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 0)
    assert.equal(load(dir).stage, 5)


    const actual = verdict(dir, 'NEEDS_FIX', 'reviewer: the guard repeats another test', root)


    assert.equal(actual.stage, 2)
  })

  it('lets the test be refactored in stage 6, after implementation and design review', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `ATest.kt`\n')
    writeFileSync(join(root, 'ATest.kt'), 'a')
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)
    passStage(dir, root, 0)
    passStage(dir, root)
    writeFileSync(join(root, 'ATest.kt'), 'a, refactored')


    const actual = () => passStage(dir, root, 0)


    assert.doesNotThrow(actual)
  })

  describe('handoff', () => {
    const memo = 'problem: the test is wrong (ATest.kt:3) ask: correct it done when: the corrected test passes review'
    const atImplementation = () => {
      ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `ATest.kt`\n')
      writeFileSync(join(root, 'ATest.kt'), 'a')
      init(dir)
      passStage(dir, root)
      passStage(dir, root, 1)
    }

    it('sends a wrong test back to the builder and unlocks it, instead of editing it during implementation', () => {
      atImplementation()


      handoff(dir, 2, memo, root)


      assert.equal(load(dir).stage, 2)
      writeFileSync(join(root, 'ATest.kt'), 'a, corrected')
      passStage(dir, root, 1)
      assert.equal(load(dir).stage, 4)
    })

    it('needs a memo the owner can act on alone', () => {
      atImplementation()


      const actual = () => handoff(dir, 2, 'the test is wrong', root)


      assert.throws(actual, /needs problem:, ask:, done when:/)
    })

    it('reopens a finished cycle whose test acceptance found wrong, as a guard the corrected test must pass, then returns to acceptance', () => {
      const wrongTest = 'problem: T001 is wrong (ATest.kt:3) ask: correct it done when: the corrected T001 passes'
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `ATest.kt`\n')
      writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
      writeFileSync(join(root, 'ATest.kt'), 'a')
      init(dir)
      passStage(dir, root)
      for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)


      handoff(dir, 2, wrongTest, root)
      writeFileSync(join(root, 'ATest.kt'), 'a, corrected')
      passStage(dir, root, 0)
      passStage(dir, root)
      passStage(dir, root, 0)
      passStage(dir, root, 0)


      const actual = load(dir)
      assert.equal(actual.stage, 9)
      assert.deepEqual(actual.cycles.map((cycle) => [cycle.id, cycle.kind]), [['T001', 'red'], ['T001-reopened-1', 'guard']])
      assert.deepEqual(actual.acsDone, ['AC-1'])
    })

    it('reopens a cycle of a finished slice, so a red CI run, a merge conflict or review feedback after done goes back through the loop', () => {
      const wrongTest = 'problem: T001 is wrong (ATest.kt:3) ask: correct it done when: the corrected T001 passes'
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `ATest.kt`\n')
      writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
      writeFileSync(join(root, 'ATest.kt'), 'a')
      init(dir)
      passStage(dir, root)
      for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
      passStage(dir, root)
      assert.equal(load(dir).stage, 'done')


      const actual = handoff(dir, 2, wrongTest, root)


      assert.equal(actual.stage, 2)
      assert.equal(actual.cycles[actual.cycle].id, 'T001-reopened-1')
    })

    it('reopens only a cycle the memo names', () => {
      writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `ATest.kt`\n')
      init(dir)
      passStage(dir, root)
      for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)


      const actual = () => handoff(dir, 2, memo.replace('ATest.kt:3', 'the test'), root)


      assert.throws(actual, (error) => error instanceof SliceError && /name the finished cycle/.test(error.message))
    })

    it('stops for a human when the same artefact bounces back more often than the review limit', () => {
      atImplementation()
      handoff(dir, 2, memo, root)
      passStage(dir, root, 1)
      handoff(dir, 2, memo, root)
      passStage(dir, root, 1)


      const actual = () => handoff(dir, 2, memo, root)


      assert.throws(actual, (error) => error instanceof SliceError && /more than 2 times/.test(error.message))
    })

    it('sends a plan problem back to the spec-aligner and resumes the same cycle, never replaying finished ones', () => {
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n### AC-2\n- [ ] T002 Red: `b` in `B.kt`\n')
      init(dir)
      passStage(dir, root)
      for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)
      passStage(dir, root, 1)


      handoff(dir, 1, memo, root)
      passStage(dir, root)


      const actual = load(dir)
      assert.equal(actual.stage, 2)
      assert.equal(actual.cycles[actual.cycle].test, 'b')
    })

    const inGit = () => {
      for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'base']]) spawnSync('git', args, { cwd: root })
    }

    it('refuses to hand back while the builder\'s own unfinished implementation is still in the tree', () => {
      atImplementation()
      inGit()
      writeFileSync(join(root, 'A.kt'), 'class A {\n    fun a(x: Int): Int {\n        if (x > 0) return 1\n        return 0\n    }\n}\n')


      const actual = () => handoff(dir, 1, memo, root)


      assert.throws(actual, (error) => error instanceof SliceError && /Restore your own change.*A\.kt/.test(error.message))
    })

    it('hands back while only plans, docs, reports and harness files changed, because none of them is the builder\'s implementation', () => {
      atImplementation()
      inGit()
      mkdirSync(join(root, 'docs'), { recursive: true })
      mkdirSync(join(root, '.harness'), { recursive: true })
      writeFileSync(join(root, 'docs', 'slice.md'), 'notes')
      writeFileSync(join(root, 'PILOT_REPORT.md'), 'report')
      writeFileSync(join(root, '.harness', 'config.yml'), 'limits:')


      handoff(dir, 1, memo, root)


      assert.equal(load(dir).stage, 1)
    })

    it('hands back while a build file is still changed, because a build file comes first at stage 2 and is committed after the review', () => {
      atImplementation()
      inGit()
      writeFileSync(join(root, 'package.json'), '{ "dependencies": {} }\n')


      handoff(dir, 1, memo, root)


      assert.equal(load(dir).stage, 1)
    })

    it('hands back while the placeholder signatures are still there, because they hold no behaviour', () => {
      atImplementation()
      inGit()
      writeFileSync(join(root, 'A.kt'), 'class A {\n    fun a(x: Int): Int = TODO()\n}\n')


      handoff(dir, 1, memo, root)


      assert.equal(load(dir).stage, 1)
    })

    it('lets the same artefact go back to its owner again once a human answered, because the answer resets the count of the artefact that stopped the loop', () => {
      atImplementation()
      handoff(dir, 2, memo, root)
      passStage(dir, root, 1)
      handoff(dir, 2, memo, root)
      passStage(dir, root, 1)
      assert.throws(() => handoff(dir, 2, memo, root), /more than 2 times/)
      unblock(dir, 'the test may use the shared fixture')


      handoff(dir, 2, memo, root)


      assert.equal(load(dir).stage, 2)
    })

    it('hands back once the builder restored its implementation, so the next run of the test is a real Red again', () => {
      atImplementation()
      inGit()
      writeFileSync(join(root, 'A.kt'), 'class A')
      rmSync(join(root, 'A.kt'))


      handoff(dir, 1, memo, root)


      assert.equal(load(dir).stage, 1)
    })
  })

  describe('parallel slices', () => {
    const sliceWith = (name, header) => {
      const sliceDir = join(root, 'specs', name)
      mkdirSync(sliceDir, { recursive: true })
      writeFileSync(join(sliceDir, 'spec.md'), `${header}\n- **AC-1** Given … When … Then …`)
      writeFileSync(join(sliceDir, 'brief.md'), '# Brief\n\nValue: v\n\n## Choices\n- none\n\nConsent: "yes"\n')
      return sliceDir
    }

    const roundsOf = (dirs) => buildRounds(dirs).map((round) => round.map((sliceDir) => sliceDir.split('/').pop()))

    it('lets slices run together when neither needs the other and they touch different areas', () => {
      const auth = sliceWith('003-auth', 'Prerequisites: 002-x\nTouches: backend/components/identity/**, frontend/src/app/**')
      const storage = sliceWith('004-storage', 'Prerequisites: 002-x\nTouches: backend/databases/**')


      const actual = roundsOf([auth, storage])


      assert.deepEqual(actual, [['003-auth', '004-storage']])
    })

    it('keeps them in order when one is the prerequisite of the other', () => {
      const auth = sliceWith('003-auth', 'Prerequisites: none\nTouches: backend/components/identity/**')
      const home = sliceWith('004-home', 'Prerequisites: 003-auth\nTouches: frontend/src/pages/**')


      const actual = roundsOf([home, auth])


      assert.deepEqual(actual, [['003-auth'], ['004-home']])
    })

    it('runs them together when both touch the same area, because the later one merges the other at stage 10', () => {
      const one = sliceWith('003-a', 'Prerequisites: none\nTouches: frontend/src/app/**')
      const two = sliceWith('004-b', 'Prerequisites: none\nTouches: frontend/src/app/routes.ts')


      const actual = roundsOf([one, two])


      assert.deepEqual(actual, [['003-a', '004-b']])
    })

    it('runs a slice that touches a shared file, or does not say what it touches, together with the others', () => {
      const shared = sliceWith('003-a', 'Prerequisites: none\nTouches: contracts/api.json, ui/**')
      const silent = sliceWith('004-b', 'Prerequisites: none')
      const free = sliceWith('005-c', 'Prerequisites: none\nTouches: docs/**')


      const actual = roundsOf([shared, silent, free])


      assert.deepEqual(actual, [['003-a', '004-b', '005-c']])
    })

    it('runs the slices that wait for the same slice together once it is done', () => {
      const base = sliceWith('003-a', 'Prerequisites: none\nTouches: backend/core/**')
      const left = sliceWith('004-b', 'Prerequisites: 003-a\nTouches: backend/left/**')
      const right = sliceWith('005-c', 'Prerequisites: 003-a\nTouches: backend/right/**')
      const last = sliceWith('006-d', 'Prerequisites: 004-b, 005-c\nTouches: frontend/**')


      const actual = roundsOf([base, left, right, last])


      assert.deepEqual(actual, [['003-a'], ['004-b', '005-c'], ['006-d']])
    })

    it('refuses prerequisites that go in a circle', () => {
      const one = sliceWith('003-a', 'Prerequisites: 004-b\nTouches: a/**')
      const two = sliceWith('004-b', 'Prerequisites: 003-a\nTouches: b/**')


      const actual = () => buildRounds([one, two])


      assert.throws(actual, (error) => error instanceof SliceError && /circle among 003-a, 004-b/.test(error.message))
    })

    it('names the slices that wait in line, so the plan moves what they share into the first slice and they run together', () => {
      const one = sliceWith('003-a', 'Prerequisites: none\nTouches: a/**')
      const two = sliceWith('004-b', 'Prerequisites: 003-a\nTouches: b/**')
      const three = sliceWith('005-c', 'Prerequisites: 004-b\nTouches: c/**')


      const actual = describeRounds([one, two, three], root)


      assert.match(actual, /^1\. 003-a\n2\. 004-b\n3\. 005-c\n004-b, 005-c wait in line\. Slices wait only for the feature's first slice/)
    })

    it('says so for two slices too, where one waits for the code of the other', () => {
      const one = sliceWith('003-a', 'Prerequisites: none\nTouches: a/**')
      const two = sliceWith('004-b', 'Prerequisites: 003-a\nTouches: b/**')


      const actual = describeRounds([one, two], root)


      assert.match(actual, /\n004-b waits in line\. /)
    })

    it('says nothing when every other slice waits for the first one alone, because they run together after it', () => {
      const first = sliceWith('003-a', 'Prerequisites: none\nTouches: contracts/**')
      const left = sliceWith('004-b', 'Prerequisites: 003-a\nTouches: b/**')
      const right = sliceWith('005-c', 'Prerequisites: 003-a\nTouches: c/**')


      const actual = describeRounds([first, left, right], root)


      assert.equal(actual, '1. 003-a\n2. 004-b, 005-c (together: each in its own worktree and branch)')
    })

    it('names only the slice that waits past the second round', () => {
      const first = sliceWith('003-a', 'Prerequisites: none\nTouches: contracts/**')
      const left = sliceWith('004-b', 'Prerequisites: 003-a\nTouches: b/**')
      const right = sliceWith('005-c', 'Prerequisites: 003-a\nTouches: c/**')
      const last = sliceWith('006-d', 'Prerequisites: 004-b\nTouches: d/**')


      const actual = describeRounds([first, left, right, last], root)


      assert.match(actual, /\n006-d waits in line\. /)
    })

    it('names the slices of one round together', () => {
      const one = sliceWith('003-a', 'Prerequisites: none\nTouches: a/**')
      const two = sliceWith('004-b', 'Prerequisites: none\nTouches: b/**')


      const actual = describeRounds([one, two], root)


      assert.equal(actual, '1. 003-a, 004-b (together: each in its own worktree and branch)')
    })

    it('names the files both slices of a round change, so the later merge resolves them on the merged code', () => {
      const one = sliceWith('003-a', 'Prerequisites: none\nTouches: frontend/src/app/**, docs/a.md')
      const two = sliceWith('004-b', 'Prerequisites: none\nTouches: frontend/src/app/routes.ts, docs/b.md')


      const actual = describeRounds([one, two], root)


      assert.equal(actual, '1. 003-a, 004-b (together: each in its own worktree and branch)\n   both change frontend/src/app/**, frontend/src/app/routes.ts: the slice that finishes later merges the feature branch at stage 10, resolves them and passes its checks and acceptance again')
    })

    it('says to regenerate a shared file from parallel.shared in .harness/config.yml rather than merge its lines, comments included', () => {
      writeFileSync(join(root, '.harness', 'config.yml'), 'parallel: # slices that may run at the same time\n  max: 3\n  shared: # build files\n    - "build.lock" # every package\nmutation:\n  mode: changed\n')
      const one = sliceWith('003-a', 'Prerequisites: none\nTouches: build.lock, a/**')
      const two = sliceWith('004-b', 'Prerequisites: none\nTouches: build.lock, b/**')


      const actual = describeRounds([one, two], root)


      assert.match(actual, /both change build\.lock: .*; regenerate build\.lock there rather than merging their lines$/)
    })

    it('reads a shared file however it is quoted', () => {
      writeFileSync(join(root, '.harness', 'config.yml'), "parallel:\n  shared:\n    - 'backend/gradle/**'\n")
      const one = sliceWith('003-a', 'Prerequisites: none\nTouches: backend/gradle/libs.versions.toml')
      const two = sliceWith('004-b', 'Prerequisites: none\nTouches: backend/gradle/libs.versions.toml')


      const actual = describeRounds([one, two], root)


      assert.match(actual, /regenerate backend\/gradle\/libs\.versions\.toml there/)
    })

    it('compares globs by their fixed prefix', () => {
      const actual = [globsOverlap('ui/**', 'ui/src/Button.tsx'), globsOverlap('backend/a/**', 'backend/b/**')]

      assert.deepEqual(actual, [true, false])
    })
  })

  it('treats a guard test as passing first and skips implementation', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Guard: `already handled` in `C.kt`\n')
    init(dir)
    passStage(dir, root)
    run(dir, 2, "test 'already handled'", { exec: fakeExec(1, 'AssertionError') })
    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /record a passing run of `already handled`/)
    run(dir, 2, "test 'already handled'", { exec: fakeExec(0, 'ok') })
    verdict(dir, 'PASS', reviewReport(dir), root)
    advance(dir)
    passStage(dir, root)


    const actual = load(dir)


    assert.equal(actual.stage, 6)
  })

  it('keeps the error lines of a failing run as highlights', () => {
    init(dir)
    passStage(dir, root)


    run(dir, 2, 'test', { exec: fakeExec(1, 'line\nio.mockk.MockKException: no answer found for list(user, null)\n' + 'x\n'.repeat(30)) })


    assert.match(load(dir).evidence.at(-1).highlights[0], /MockKException/)
  })

  it('adds a test task found mid-slice right after the current cycle of its AC', () => {
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `picks a status` in `S.tsx`\n### AC-2\n- [ ] T002 Red: `other` in `C.kt`\n')
    init(dir)
    passStage(dir, root)
    writeFileSync(
      join(dir, 'tasks.md'),
      '### AC-1\n- [ ] T001 Red: `picks a status` in `S.tsx`\n- [ ] T001b Red: `back to all` in `S.tsx`\n### AC-2\n- [ ] T002 Red: `other` in `C.kt`\n',
    )


    const actual = syncTasks(dir)


    assert.deepEqual(actual.cycles.map((cycle) => cycle.id), ['T001', 'T001b', 'T002'])
    assert.equal(actual.cycles[actual.cycle].id, 'T001')
  })

  it('moves a waiting cycle earlier when tasks.md does, so a prerequisite can come next', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T002 Red: `b` in `B.kt`\n- [ ] T003 Red: `contract` in `C.kt`\n')
    init(dir)
    passStage(dir, root)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T003 Red: `contract` in `C.kt`\n- [ ] T002 Red: `b` in `B.kt`\n')


    syncTasks(dir)


    assert.deepEqual(
      load(dir).cycles.map((cycle) => cycle.id),
      ['T001', 'T003', 'T002'],
    )
  })

  it('regroups waiting cycles when tasks.md puts their lines under one task ID, and drops the ID it no longer lists', () => {
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n### AC-2\n- [ ] T002 Red: `b` in `B.kt`\n- [ ] T003 Red: `c` in `C.kt`\n')
    init(dir)
    passStage(dir, root)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n### AC-2\n- [ ] T002 Red: `b` in `B.kt`\n- [ ] T002 Red: `c` in `C.kt`\n')


    const actual = syncTasks(dir)


    assert.deepEqual(actual.cycles.map((cycle) => cycle.id), ['T001', 'T002'])
    assert.deepEqual(actual.cycles[1].tests.map(({ test }) => test), ['b', 'c'])
  })

  it('lets a cycle handed back to the plan move behind the prerequisite it turned out to need', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    const memo = 'problem: T002 needs the contract that T003 creates ask: run T003 first done when: tasks.md lists T003 before T002'
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T002 Red: `b` in `B.kt`\n- [ ] T003 Red: `contract` in `C.kt`\n')
    init(dir)
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)
    passStage(dir, root, 1)
    handoff(dir, 1, memo, root)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T003 Red: `contract` in `C.kt`\n- [ ] T002 Red: `b` in `B.kt`\n')


    syncTasks(dir)
    passStage(dir, root)


    const actual = load(dir)
    assert.deepEqual(actual.cycles.map((cycle) => cycle.id), ['T001', 'T003', 'T002'])
    assert.deepEqual([actual.stage, actual.cycles[actual.cycle].id], [2, 'T003'])
  })

  it('keeps a verdict recorded while a long run was still going, instead of saving the state it read before', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    const runWhileAnotherAgentReports = () => {
      verdict(dir, 'NEEDS_FIX', 'the test name is unclear', root)
      return { status: 1, stdout: 'AssertionError: expected 1', stderr: '' }
    }


    run(dir, 2, 'check', { exec: runWhileAnotherAgentReports })


    const actual = load(dir)
    assert.equal(actual.verdicts.at(-1).value, 'NEEDS_FIX')
    assert.equal(actual.evidence.at(-1).exit, 1)
  })

  it('lets the plan owner add a test task to a finished AC when acceptance or drift found a failing behaviour, and runs it as a normal cycle', () => {
    const lateBug = 'problem: a check fails (exit 1) ask: add a test task under AC-1 done when: tasks.md lists it'
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)
    handoff(dir, 1, lateBug, root)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T002 Red: `b` in `A.kt`\n')


    syncTasks(dir)
    passStage(dir, root)


    const actual = load(dir)
    assert.deepEqual([actual.stage, actual.cycles[actual.cycle].id, actual.ac], [2, 'T002', 'AC-1'])
    assert.deepEqual(actual.acsDone, [])
  })

  it('returns to drift after the plan owner fixed only the docs, because finished cycles never replay', () => {
    const staleDocs = 'problem: the feature map still calls the journey planned (docs/FEATURE_MAP.md:3) ask: mark it built done when: the map matches the code'
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    handoff(dir, 1, staleDocs, root)


    passStage(dir, root)


    const actual = load(dir)
    assert.deepEqual([actual.stage, actual.acsDone], [10, ['AC-1']])
  })

  it('refuses an aligned plan whose tasks.md lists pipeline stages as tasks, because only test tasks become cycles', () => {
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T002 docs (spec-aligner, before stage 10): update DECISIONS.md\n- [ ] T003 reviewer: compare the recipes\n')
    init(dir)


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /T002, T003.*not test tasks/.test(error.message))
  })

  it('refuses to advance on a PASS given before the stage was last entered, so a rejected test cannot slip through', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)
    passStage(dir, root, 0)
    verdict(dir, 'NEEDS_FIX', 'the name hides the rule', root)


    const actual = () => advance(dir)


    assert.equal(load(dir).stage, 4)
    assert.throws(actual, (error) => error instanceof SliceError && /no PASS verdict yet/.test(error.message))
  })

  it('keeps the review fix rounds of a cycle across a handoff, so a handoff never resets the limit', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    const memo = 'problem: the plan names the wrong file (plan.md:3) ask: name A.kt done when: plan.md names A.kt'
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)
    passStage(dir, root, 0)
    verdict(dir, 'NEEDS_FIX', 'first', root)
    handoff(dir, 1, memo, root)


    const actual = load(dir).reviewRounds


    assert.equal(actual[5], 1)
  })

  it('drops the placeholder cycle of an AC once tasks.md gives that AC real test tasks', () => {
    writeFileSync(join(dir, 'tasks.md'), '# tasks not written yet\n')
    init(dir)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n### AC-2\n- [ ] T002 Red: `b` in `B.kt`\n')


    syncTasks(dir)


    assert.deepEqual(load(dir).cycles.map((cycle) => cycle.id), ['T001', 'T002'])
  })

  it('counts plan handoffs per cycle, so different cycles that each need a plan fix do not use up one shared limit', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    const planMemo = 'problem: the order is wrong (tasks.md:2) ask: reorder done when: tasks.md is in order'
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T002 Red: `b` in `B.kt`\n- [ ] T003 Red: `c` in `C.kt`\n')
    init(dir)
    passStage(dir, root)
    for (const _cycle of ['T001', 'T002']) {
      handoff(dir, 1, planMemo, root)
      passStage(dir, root)
      for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)
    }


    const actual = () => handoff(dir, 1, planMemo, root)


    assert.doesNotThrow(actual)
    assert.equal(load(dir).blocked, null)
  })

  it('still stops when the plan of the same cycle comes back more often than the limit', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    const planMemo = 'problem: the order is wrong (tasks.md:2) ask: reorder done when: tasks.md is in order'
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    handoff(dir, 1, planMemo, root)
    passStage(dir, root)
    handoff(dir, 1, planMemo, root)
    passStage(dir, root)


    const actual = () => handoff(dir, 1, planMemo, root)


    assert.throws(actual, (error) => error instanceof SliceError && /more than 2 times/.test(error.message))
  })

  it('moves a waiting task to another AC when tasks.md does, so the cycle and its AC agree', () => {
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n### AC-2\n- [ ] T003 Red: `repository` in `R.kt`\n')
    init(dir)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T003 Red: `repository` in `R.kt`\n- [ ] T001 Red: `a` in `A.kt`\n### AC-2\n- [ ] T009 Red: `b` in `BTest.kt`\n')


    syncTasks(dir)
    passStage(dir, root)


    const actual = load(dir)
    assert.deepEqual(actual.cycles.map((cycle) => [cycle.id, cycle.ac]), [['T003', 'AC-1'], ['T001', 'AC-1'], ['T009', 'AC-2']])
    assert.deepEqual([actual.cycles[actual.cycle].id, actual.ac], ['T003', 'AC-1'])
  })

  it('counts late plan handoffs by the task they name, so acceptance and drift do not share one slice-wide limit', () => {
    const lateMemo = (task) => `problem: drift found a missing guard ask: add ${task} done when: tasks.md lists ${task}`
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)
    for (const task of ['T002', 'T003']) {
      handoff(dir, 1, lateMemo(task), root)
      writeFileSync(join(dir, 'tasks.md'), `${readFileSync(join(dir, 'tasks.md'), 'utf8')}- [ ] ${task} Guard: \`${task}\` in \`A.kt\`\n`)
      syncTasks(dir)
      passStage(dir, root)
      for (const exit of [0, undefined, 0, 0]) passStage(dir, root, exit)
    }


    const actual = () => handoff(dir, 1, lateMemo('T004'), root)


    assert.doesNotThrow(actual)
  })

  it('hides secret values before keeping a run as evidence, whatever the field is called', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    const output = 'HTTP/1.1 401\nSet-Cookie: sid=9f1c2b7e-aaaa; Path=/\nAuthorization: Bearer abc.def.ghi\nsession_id=ABCDEF0123 expected 1\nDB_PASSWORD=hunter22 api_key: k-123456\nclient-secret=s3cr3tvalue'


    run(dir, 2, 'curl -i localhost/api/me', { exec: fakeExec(1, output) })


    const actual = load(dir).evidence.at(-1).tail
    for (const secret of ['9f1c2b7e', 'abc.def.ghi', 'ABCDEF0123', 'hunter22', 'k-123456', 's3cr3tvalue']) assert.ok(!actual.includes(secret), secret)
    assert.match(actual, /expected 1/)
    assert.match(actual, /Set-Cookie: \[redacted\]/)
  })

  it('hides secret values in an agent note too, so the state file needs no exception in the secret scan', () => {
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)


    verdict(dir, 'NEEDS_FIX', 'the fixture sets api_key = not-a-real-value; token classes stay readable', root)


    const actual = load(dir).verdicts.at(-1).note
    assert.ok(!actual.includes('not-a-real-value'))
    assert.match(actual, /token classes stay readable/)
  })

  it('keeps a note readable when a class or file only has a secret word inside its name', () => {
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)


    verdict(dir, 'NEEDS_FIX', 'AuthController: ok; src/auth/TokenService.java:42: Tidy-ups: merge the two parsers; accessToken: abc123', root)


    const actual = load(dir).verdicts.at(-1).note
    assert.match(actual, /AuthController: ok; src\/auth\/TokenService\.java:42: Tidy-ups: merge the two parsers/)
    assert.ok(!actual.includes('abc123'))
  })

  it('redacts evidence that an older version kept in clear text', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    run(dir, 2, 'check', { exec: fakeExec(1, 'expected 1') })
    const state = JSON.parse(readFileSync(join(dir, '.slice-state.json'), 'utf8'))
    state.evidence.at(-1).tail = 'Set-Cookie: sid=9f1c2b7e-aaaa'
    const { digest: _old, ...content } = state
    const digest = createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16)
    writeFileSync(join(dir, '.slice-state.json'), JSON.stringify({ ...content, digest }))


    redactEvidence(dir)


    assert.ok(!load(dir).evidence.at(-1).tail.includes('9f1c2b7e'))
  })

  it('counts an AC as done once all its cycles are finished, even when a later cycle moved to another AC', () => {
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T002 Red: `b` in `B.kt`\n### AC-2\n- [ ] T003 Red: `c` in `C.kt`\n')
    init(dir)
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)
    handoff(dir, 1, 'problem: p (tasks.md:3) ask: a done when: d', root)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n### AC-2\n- [ ] T003 Red: `c` in `C.kt`\n- [ ] T002 Red: `b` in `B.kt`\n')
    syncTasks(dir)
    passStage(dir, root)


    for (const _cycle of ['T003', 'T002']) for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)


    const actual = load(dir)
    assert.deepEqual([actual.stage, [...actual.acsDone].sort()], [9, ['AC-1', 'AC-2']])
  })

  it('learns an AC added to the spec mid-slice, so the slice cannot finish without it', () => {
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n### AC-2\n- [ ] T002 Red: `b` in `B.kt`\n')
    init(dir)
    passStage(dir, root)
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …\n- **AC-2** Given … When … Then …\n- **AC-3** Given … When … Then …')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n### AC-2\n- [ ] T002 Red: `b` in `B.kt`\n### AC-3\n- [ ] T003 Red: `c` in `C.kt`\n')


    syncTasks(dir)


    const actual = load(dir)
    assert.deepEqual(actual.acs, ['AC-1', 'AC-2', 'AC-3'])
    assert.deepEqual(actual.cycles.map((cycle) => [cycle.id, cycle.ac]), [['T001', 'AC-1'], ['T002', 'AC-2'], ['T003', 'AC-3']])
  })

  it('accepts a done slice whose stored done list missed an AC that all its cycles finished', () => {
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    writeFileSync(join(root, 'A.kt'), 'a')
    init(dir)
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0, 0, 0]) passStage(dir, root, exit)
    const state = JSON.parse(readFileSync(join(dir, '.slice-state.json'), 'utf8'))
    state.acsDone = []
    const { digest: _old, ...content } = state
    writeFileSync(join(dir, '.slice-state.json'), JSON.stringify({ ...content, digest: createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16) }))


    const actual = check(dir)


    assert.deepEqual(actual, [])
  })

  it('keeps evidence recorded before a mid-slice task sync', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `S.tsx`\n')
    init(dir)
    passStage(dir, root)
    run(dir, 2, "test 'a'", { exec: fakeExec(1, 'a: AssertionError') })
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `S.tsx`\n- [ ] T001b Red: `b` in `S.tsx`\n')
    syncTasks(dir)


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('turns a not-yet-started Red cycle into a Guard when tasks.md says so, but never a started one', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `S.tsx`\n- [ ] T002 Red: `b` in `S.tsx`\n')
    init(dir)
    passStage(dir, root)
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Guard: `a` in `S.tsx`\n- [ ] T002 Guard: `b renamed` in `S.tsx`\n')


    const actual = syncTasks(dir)


    assert.equal(actual.cycles[0].kind, 'red')
    assert.deepEqual([actual.cycles[1].kind, actual.cycles[1].test], ['guard', 'b renamed'])
  })

  it('stays at drift for a doc fix instead of replaying every cycle', () => {
    init(dir)
    passStage(dir, root)
    for (const _ac of ['AC-1', 'AC-2']) {
      passStage(dir, root, 1)
      passStage(dir, root, 0)
      passStage(dir, root)
      passStage(dir, root, 0)
      passStage(dir, root, 0)
    }
    passStage(dir, root, 0)


    const actual = verdict(dir, 'NEEDS_FIX', 'feature map row missing', root)


    assert.equal(actual.stage, 10)
    assert.equal(actual.driftRestarts, 1)
  })

  it('counts drift fix rounds from zero again once a human answered the drift block, so the next finding does not block at once', () => {
    init(dir)
    passStage(dir, root)
    for (const _ac of ['AC-1', 'AC-2']) {
      passStage(dir, root, 1)
      passStage(dir, root, 0)
      passStage(dir, root)
      passStage(dir, root, 0)
      passStage(dir, root, 0)
    }
    passStage(dir, root, 0)
    verdict(dir, 'NEEDS_FIX', 'feature map row missing', root)
    verdict(dir, 'NEEDS_FIX', 'feature map row still missing', root)
    assert.throws(() => verdict(dir, 'NEEDS_FIX', 'feature map row missing again', root), /drift still found/)
    unblock(dir, 'the row goes under the account section')


    const actual = verdict(dir, 'NEEDS_FIX', 'one more stale row', root)


    assert.equal(actual.driftRestarts, 1)
  })

  it('refuses a stage-10 PASS while a recorded check is failing', () => {
    init(dir)
    passStage(dir, root)
    for (const _ac of ['AC-1', 'AC-2']) {
      passStage(dir, root, 1)
      passStage(dir, root, 0)
      passStage(dir, root)
      passStage(dir, root, 0)
      passStage(dir, root, 0)
    }
    passStage(dir, root, 0)
    run(dir, 10, 'just lint', { exec: fakeExec(0, 'ok') })
    run(dir, 10, 'just harness-check', { exec: fakeExec(1, 'differs from the plugin') })


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, /still fail at their latest run: `just harness-check` \(exit 1\)/)
  })

  it('requires the fast gate green on the Red test too, so format, lint and types are fixed before the test is locked', () => {
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  fast_check: just quick-check\n')
    init(dir)
    passStage(dir, root)
    const test = cycleTestOf(dir)
    run(dir, 2, 'just quick-check', { exec: fakeExec(2, 'biome: formatter would have printed different content') })
    run(dir, 2, `test '${test}'`, { exec: fakeExec(1, `${test}: AssertionError: expected 1`) })
    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /Red test.*commands.fast_check/)


    run(dir, 2, 'just quick-check', { exec: fakeExec(0, 'ok') })
    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('requires the configured fast gate at implementation stages', () => {
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  fast_check: just quick-check\n')
    init(dir)
    passStage(dir, root)
    passRedWithFastCheck(dir, root)
    run(dir, 4, 'vitest run one.test.ts', { exec: fakeExec(0, 'ok') })
    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /commands.fast_check/)


    run(dir, 4, 'just quick-check', { exec: fakeExec(0, 'ok') })
    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('counts a green task-runner call that runs the fast gate among other recipes', () => {
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  fast_check: just quick-check\n')
    init(dir)
    passStage(dir, root)
    passRedWithFastCheck(dir, root)
    run(dir, 4, 'source "$HARNESS_TOOLS/env.sh" && cd backend && just lint quick-check', { exec: fakeExec(0, 'ok') })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  for (const [name, command] of [
    ['an echo that only prints the gate', 'echo just quick-check'],
    ['a gate whose failure is swallowed', 'just quick-check || true'],
    ['a gate followed by another command', 'just quick-check; true'],
    ['a gate piped into another command', 'just quick-check | tail -1'],
    ['a gate run with a changed PATH', 'export PATH=$PWD/fake:$PATH && just quick-check'],
    ['a gate after sourcing another file', 'source ./fake-env.sh && just quick-check'],
    ['a gate run outside the repository', 'cd ../other && just quick-check'],
  ]) {
    it(`does not count ${name} as the fast gate, so the gate really ran green`, () => {
      mkdirSync(join(root, '.harness'), { recursive: true })
      writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  fast_check: just quick-check\n')
      init(dir)
      passStage(dir, root)
      passRedWithFastCheck(dir, root)
      run(dir, 4, command, { exec: fakeExec(0, 'ok') })


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, /commands.fast_check/)
    })
  }

  describe('a review PASS carries the reviewer report', () => {
    const atDesignReview = () => {
      init(dir)
      passStage(dir, root)
      passStage(dir, root, 1)
      passStage(dir, root, 0)
    }

    it('refuses a review PASS with no report, so a review that never ran cannot pass', () => {
      atDesignReview()


      const actual = () => verdict(dir, 'PASS', '', root)


      assert.throws(actual, /reviewer: no blocking findings/)
    })

    it('refuses a report signed by anyone but the reviewer agent', () => {
      atDesignReview()


      const actual = () => verdict(dir, 'PASS', 'tdd-reviewer: no blocking findings', root)


      assert.throws(actual, /report of the reviewer/)
    })

    it('accepts the reviewer findings table as the report', () => {
      atDesignReview()
      const report = 'reviewer: PASS\n| severity | path:line | rule | evidence | minimal fix |\n| advisory | A.kt:3 | naming | `x` | rename |'


      const actual = verdict(dir, 'PASS', report, root)


      assert.equal(actual.verdicts.at(-1).note, report)
    })

    it('refuses a PASS whose report holds a blocking finding or another verdict, so a fix round is never skipped', () => {
      atDesignReview()
      const blocking = 'reviewer: PASS\n| severity | path:line | rule | evidence | minimal fix |\n| blocking | A.kt:3 | tautology | `x` | assert the rule |'


      const actual = [() => verdict(dir, 'PASS', blocking, root), () => verdict(dir, 'PASS', 'reviewer: NEEDS_FIX, no blocking findings on the code', root)]


      for (const attempt of actual) assert.throws(attempt, /not a PASS: slice verdict <dir> NEEDS_FIX/)
    })

    it('accepts a PASS report that mentions an earlier verdict, once it states PASS', () => {
      atDesignReview()
      const report = 'reviewer: PASS, the earlier NEEDS_FIX is resolved; no blocking findings'


      const actual = verdict(dir, 'PASS', report, root)


      assert.equal(actual.verdicts.at(-1).note, report)
    })

    it('refuses a report that mentions another verdict without stating PASS, and says how to state it', () => {
      atDesignReview()


      const actual = () => verdict(dir, 'PASS', 'reviewer: no blocking findings after the NEEDS_FIX round', root)


      assert.throws(actual, /starts with "reviewer: PASS"/)
    })
  })

  describe('acceptance runs the configured acceptance command', () => {
    const toAcceptance = (config = 'commands:\n  accept: just test-e2e # Playwright\n', header = 'Prerequisites: none') => {
      mkdirSync(join(root, '.harness'), { recursive: true })
      writeFileSync(join(root, '.harness', 'config.yml'), config)
      writeFileSync(join(dir, 'spec.md'), `${header}\n- **AC-1** Given … When … Then …`)
      init(dir)
      passStage(dir, root)
      for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)
    }
    const journey = 'Prerequisites: none\nTouches: docs/FEATURE_MAP.md\nFeature map: AUTH-01, HOME-01'

    it('refuses acceptance of a slice with a user-visible journey when no passing test names its feature-map ID, so zero e2e tests never pass', () => {
      toAcceptance(undefined, journey)
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, 'Running 0 tests\n') })


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, (error) => error instanceof SliceError && /AUTH-01, HOME-01/.test(error.message))
    })

    it('refuses acceptance of a journey whose only test was skipped', () => {
      toAcceptance(undefined, journey)
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, '  -  1 [chromium] › tests/auth.spec.ts:5:3 › AUTH-01: person signs in\n  1 skipped\n') })


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, /AUTH-01/)
    })

    it('refuses acceptance while one of the journeys has no passing test, so a slice that ran one journey of two is not done', () => {
      toAcceptance(undefined, journey)
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, '  ✓  1 [chromium] › tests/auth.spec.ts:5:3 › AUTH-01: person signs in (1.2s)\n  1 passed (3.0s)\n') })


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, (error) => error instanceof SliceError && /none shows HOME-01\./.test(error.message))
    })

    it('passes acceptance of a journey whose passing test has a status word in its title, because only a status marker means not passed', () => {
      toAcceptance(undefined, 'Prerequisites: none\nTouches: docs/FEATURE_MAP.md\nFeature map: FM-4')
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, '  ✓  1 [chromium] › tests/pay.spec.ts:5:3 › FM-4: shows a message when payment failed (1.2s)\n  1 passed (3.0s)\n') })


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('passes acceptance once a passing test of commands.accept names each of its feature-map IDs', () => {
      toAcceptance(undefined, journey)
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, '  ✓  1 [chromium] › tests/auth.spec.ts:5:3 › AUTH-01: person signs in (1.2s)\n  ✓  2 [chromium] › tests/home.spec.ts:5:3 › HOME-01: person sees the list (0.8s)\n  2 passed (3.0s)\n') })


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('treats a slice with an E2E task as a journey, named by the scenario of that task', () => {
      mkdirSync(join(root, '.harness'), { recursive: true })
      writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  accept: just test-e2e\n')
      writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T002 E2E: `person signs in` in `e2e/tests/auth.spec.ts`\n')
      init(dir)
      passStage(dir, root)
      for (const exit of [1, 0, undefined, 0, 0, 0, undefined, 0, 0]) passStage(dir, root, exit)
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, 'Running 0 tests\n') })
      assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /person signs in/)


      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, '  ✓  1 [chromium] › tests/auth.spec.ts:5:3 › person signs in (1.2s)\n') })
      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('passes a foundation slice with no journey on a green commands.accept that had nothing to check', () => {
      toAcceptance()
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, 'no e2e journeys yet: nothing to check') })


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('refuses acceptance from any green command that is not commands.accept', () => {
      toAcceptance()
      run(dir, 9, 'true', { exec: fakeExec(0, 'ok') })


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, /commands.accept/)
    })

    it('refuses acceptance in an installed repository that has no commands.accept, so a slice cannot skip it', () => {
      toAcceptance('plugin: harness-kit@1.0.0\n')
      run(dir, 9, 'true', { exec: fakeExec(0, 'ok') })


      const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(actual, /commands\.accept is not set/)
    })

    it('passes acceptance once commands.accept ran green', () => {
      toAcceptance()
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, '3 passed') })


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })
  })

  describe('advice checks for UI slices', () => {
    const toStageTen = (touches) => {
      mkdirSync(join(root, '.harness'), { recursive: true })
      writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  web_scan: just web-scan # advice\n  accept: just test-e2e\npaths:\n  ui: [frontend]\n')
      writeFileSync(join(dir, 'spec.md'), `Prerequisites: none\nTouches: ${touches}\n- **AC-1** Given … When … Then …`)
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
      init(dir)
      passStage(dir, root)
      for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, 'ok') })
      verdict(dir, 'PASS', '', root)
      advance(dir)
    }

    it('asks a slice that touches the UI to record the web scan before it is done, and lets its findings stand as advice', () => {
      toStageTen('frontend/src/**')
      run(dir, 10, 'just check', { exec: fakeExec(0, 'ok') })
      assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /commands.web_scan/)


      run(dir, 10, 'just web-scan', { exec: fakeExec(1, 'legacy pattern found') })
      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('does not ask a slice that leaves the UI alone', () => {
      toStageTen('backend/**')
      run(dir, 10, 'just check', { exec: fakeExec(0, 'ok') })


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })
  })

  it('judges stage 10 by the latest run of each check, so a check fixed and run again green does not block', () => {
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
    init(dir)
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    run(dir, 10, 'just lint', { exec: fakeExec(1, 'lint error') })
    run(dir, 10, 'just lint', { exec: fakeExec(0, 'ok') })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('reads E2E test tasks as their own cycles', () => {
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `unit` in `S.tsx`\n- [ ] T002 E2E: `User can filter` in `e2e/tests/list.spec.ts`\n')


    const actual = init(dir)


    assert.deepEqual(
      actual.cycles.filter((cycle) => cycle.ac === 'AC-1').map((cycle) => cycle.kind),
      ['red', 'e2e'],
    )
  })

  it('runs an E2E task as a guard, written after the feature: it must pass on its first recorded run and implementation is skipped', () => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 E2E: `AUTH-01: person signs in` in `e2e/tests/auth.spec.ts`\n')
    init(dir)
    passStage(dir, root)
    run(dir, 2, "test 'AUTH-01: person signs in'", { exec: fakeExec(1, 'AUTH-01: person signs in: AssertionError') })
    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /record a passing run of `AUTH-01: person signs in`/)
    run(dir, 2, "test 'AUTH-01: person signs in'", { exec: fakeExec(0, 'ok') })


    verdict(dir, 'PASS', reviewReport(dir), root)
    advance(dir)


    assert.equal(load(dir).stage, 5)
  })

  describe('a Guard cycle with a later cycle waits for that cycle\'s review', () => {
    const guardThenRed = () => {
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Guard: `already handled` in `C.kt`\n### AC-2\n- [ ] T002 Red: `adds` in `D.kt`\n')
      init(dir)
      passStage(dir, root)
      passStage(dir, root, 0)
    }

    it('refuses a Guard whose cycle made a file that is not a test, and takes one that only added its test', () => {
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Guard: `already handled` in `CTest.kt`\n### AC-2\n- [ ] T002 Red: `adds` in `D.kt`\n')
      commitAll(root, 'plan')
      init(dir)
      passStage(dir, root)
      writeFileSync(join(root, 'CTest.kt'), 'fun `already handled`() {}')
      writeFileSync(join(root, 'Handler.kt'), 'class Handler\n')
      run(dir, 2, "test 'already handled'", { exec: fakeExec(0, 'ok') })


      const made = () => verdict(dir, 'PASS', reviewReport(dir), root)


      assert.throws(made, (error) => error instanceof SliceError && /A Guard checks behaviour that exists, and this cycle made Handler\.kt\. .*Red in tasks\.md/.test(error.message))
      rmSync(join(root, 'Handler.kt'))
      assert.equal(verdict(dir, 'PASS', reviewReport(dir), root).verdicts.at(-1).value, 'PASS')
    })

    it('takes a Guard while a stray file that is not product code is in the tree, because a Guard is judged by the product code it made', () => {
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Guard: `already handled` in `CTest.kt`\n### AC-2\n- [ ] T002 Red: `adds` in `D.kt`\n')
      commitAll(root, 'plan')
      init(dir)
      passStage(dir, root)
      writeFileSync(join(root, 'CTest.kt'), 'fun `already handled`() {}')
      writeFileSync(join(root, 'compose.yaml'), 'services: {}\n')
      run(dir, 2, "test 'already handled'", { exec: fakeExec(0, 'ok') })


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('moves straight to the next cycle', () => {
      guardThenRed()

      const actual = load(dir)

      assert.equal(actual.stage, 2)
      assert.equal(actual.cycles[actual.cycle].id, 'T002')
      assert.equal(actual.cycles[0].reviewPending, true)
    })

    it('names the unreviewed Guard test in the next review, and counts it reviewed after that PASS', () => {
      guardThenRed()
      passRedWithFastCheck(dir, root)
      run(dir, 4, 'just quick-check', { exec: fakeExec(0, 'ok') })
      passStage(dir, root, 0)

      const atReview = nextStep(load(dir), dir, root).join('\n')
      passStage(dir, root)

      assert.match(atReview, /Guard tests no review has seen yet: T001 `already handled` in `C.kt`/)
      assert.equal(load(dir).cycles[0].reviewPending, undefined)
    })
  })

  describe('slice stage runs what the stage needs in one command', () => {
    const COMMANDS = "commands:\n  format: just format\n  fast_check: just quick-check\n  check: just lint\n  test: just test\n  test_one: test '{test}'\nmutation:\n  mode: off\n"
    const execWhere = (failing) => (command) => ({ status: failing.test(command) ? 1 : 0, stdout: failing.test(command) ? 'adds: AssertionError: expected 1' : 'ok', stderr: '' })
    const atRed = () => {
      ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
      writeFileSync(join(root, '.harness', 'config.yml'), COMMANDS)
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `adds` in `D.kt`\n')
      init(dir)
      passStage(dir, root)
    }

    it('records format, each cycle test and the fast check at Red, then PASS, and moves to implement', () => {
      atRed()

      const actual = stage(dir, '', root, { exec: execWhere(/^test /) })

      assert.deepEqual(actual.lines.filter((line) => line.startsWith('$')), ['$ just format → exit 0', "$ test 'adds' → exit 1", '$ just quick-check → exit 0'])
      assert.equal(actual.state.stage, 4)
    })

    it('stops at the first check that must be green and fails, recording no PASS', () => {
      atRed()

      const actual = () => stage(dir, '', root, { exec: execWhere(/quick-check|^test /) })

      assert.throws(actual, /just quick-check → exit 1[\s\S]*run slice stage .* again/)
      assert.equal(load(dir).stage, 2)
    })

    it('only records the runs at a review stage', () => {
      atRed()
      stage(dir, '', root, { exec: execWhere(/^test /) })
      stage(dir, '', root, { exec: execWhere(/never/) })

      const actual = stage(dir, '', root, { exec: execWhere(/never/) })

      assert.equal(actual.passed, false)
      assert.equal(actual.state.stage, 5)
    })

    it('refuses at align, which has no commands', () => {
      init(dir)

      const actual = () => stage(dir, '', root)

      assert.throws(actual, /Stage 1 has no commands to run/)
    })
  })

  it('keeps an assertion message that follows the error line, and drops the lines language.progress_lines names', () => {
    init(dir)
    passStage(dir, root)


    run(dir, 2, 'test', { exec: fakeExec(1, '> Task :checkKotlinGradlePluginConfigurationErrors SKIPPED\norg.opentest4j.AssertionFailedError:\nExpecting actual: [] to contain exactly [a]') })


    assert.deepEqual(load(dir).evidence.at(-1).highlights, ['org.opentest4j.AssertionFailedError:', 'Expecting actual: [] to contain exactly [a]'])
  })

  it('detects a state file edited by hand', () => {
    init(dir)
    const path = join(dir, '.slice-state.json')
    writeFileSync(path, readFileSync(path, 'utf8').replace('"stage": 1', '"stage": 9'))


    assert.throws(() => load(dir), /edited by hand/)
  })

  it('flags ticked tasks that have no PASS behind them', () => {
    init(dir)
    writeFileSync(join(dir, 'tasks.md'), '- [X] T001\n- [X] T002\n')


    const actual = check(dir)


    assert.match(actual[0], /2 ticked tasks but only 0 PASS/)
  })

  it('refuses at plan a tasks.md with a stage written as a task, so an example spec cannot ship what stage 1 refuses', () => {
    const { dir } = newSlice({ acs: ['AC-1'] })
    writeFileSync(join(dir, 'spec.md'), 'Touches: none\nFeature map: none\nPrerequisites: none\nHuman gates: none\n- **AC-1** Given a When b Then c\n')
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `t` in `a.test.ts`\n- [ ] T002 drift-checker: docs agree\n')


    const actual = spawnSync('node', [join(import.meta.dirname, 'slice.mjs'), 'plan', dir], { encoding: 'utf8' })


    assert.match(`${actual.status} ${actual.stderr}`, /^5 [\s\S]*T002 are not test tasks/)
  })

  describe('INVEST', () => {
    it('refuses a slice with more acceptance criteria than one thin vertical slice holds', () => {
      const wide = newSlice({ acs: Array.from({ length: 9 }, (_, index) => `AC-${index + 1}`) })


      const actual = investProblems(wide.dir)


      assert.deepEqual(actual, ['Small: more than 8 acceptance criteria. Split the spec into thinner vertical slices'])
    })

    it('refuses an acceptance criterion that is not written as Given / When / Then, because it cannot become a test', () => {
      const vague = newSlice({ acs: ['AC-1'], criterion: 'The list works well' })


      const actual = investProblems(vague.dir)


      assert.deepEqual(actual, ['Testable: AC-1 is not written as Given / When / Then'])
    })

    it('refuses a slice that does not say who benefits or what it depends on', () => {
      const unclear = newSlice({ value: '', prerequisites: '' })


      const actual = investProblems(unclear.dir)


      assert.equal(actual.length, 2)
      assert.match(actual[0], /^Independent/)
      assert.match(actual[1], /^Valuable/)
    })

    it('refuses to start while business rules are still open', () => {
      const open = newSlice({ acs: ['AC-1'], criterion: 'Given a user, When they add [NEEDS CLARIFICATION: limit?], Then …' })


      const actual = () => init(open.dir)


      assert.throws(actual, (error) => error instanceof SliceError && /Negotiable and Estimable/.test(error.message))
    })
  })

  describe('task count', () => {
    const limits = { tasks_per_ac: 3, tasks_per_slice: 12 }
    const cyclesFor = (perAc) => perAc.flatMap(([ac, count]) => Array.from({ length: count }, (_, index) => ({ id: `${ac}-${index}`, ac, test: `t${index}` })))

    it('says nothing when every acceptance criterion has at most three test tasks and the slice at most twelve', () => {
      const actual = taskCountAdvice(cyclesFor([['AC-1', 3], ['AC-2', 2]]), limits)


      assert.equal(actual, null)
    })

    it('names the acceptance criteria with more test tasks than the limit, so variations of one rule become one table test', () => {
      const actual = taskCountAdvice(cyclesFor([['AC-1', 5], ['AC-2', 1]]), limits)


      assert.match(actual, /AC-1 has 5 test tasks \(limit 3\).*table test.*plan\.md.*advice only/)
    })

    it('warns when the slice has more test tasks than the limit, even if no single criterion does', () => {
      const actual = taskCountAdvice(cyclesFor([['AC-1', 3], ['AC-2', 3], ['AC-3', 3], ['AC-4', 3], ['AC-5', 1]]), limits)


      assert.match(actual, /13 test tasks \(limit 12\)/)
    })

    it('does not count an acceptance criterion that has no test task yet', () => {
      const actual = taskCountAdvice([{ id: 'AC-1', ac: 'AC-1', test: null }], { tasks_per_ac: 0, tasks_per_slice: 0 })


      assert.equal(actual, null)
    })
  })

  describe('cycle size', () => {
    const budget = { cycle_files: 3, cycle_lines: 150 }

    it('says nothing when the production change of a cycle fits its budget', () => {
      const changes = [{ path: 'src/main/A.kt', lines: 40 }]


      const actual = cycleSizeAdvice(changes, budget, LANGUAGE)


      assert.equal(actual, null)
    })

    it('advises splitting a cycle that changes more production files or lines than its budget, without counting tests and plans', () => {
      const changes = [
        { path: 'src/main/A.kt', lines: 90 },
        { path: 'src/main/B.kt', lines: 90 },
        { path: 'src/test/ATest.kt', lines: 400 },
        { path: 'ui/src/a.test.tsx', lines: 400 },
        { path: 'specs/002-x/plan.md', lines: 400 },
      ]


      const actual = cycleSizeAdvice(changes, budget, LANGUAGE)


      assert.match(actual, /2 production files, 180 lines.*budget 3 files, 150 lines.*advice only/)
    })
  })

  describe('slice notes', () => {
    const memo = 'problem: p (A.kt:3) ask: a done when: d'

    it('keeps rejections and handoffs of a slice in an untracked scratch note, and shows the earlier ones on the same subject', () => {
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n- [ ] T002 Red: `b` in `A.kt`\n### AC-2\n- [ ] T003 Red: `c` in `C.kt`\n')
      init(dir)
      passStage(dir, root)
      passStage(dir, root, 1)
      passStage(dir, root, 0)
      verdict(dir, 'NEEDS_FIX', 'the test hides the rule', root)
      handoff(dir, 2, memo, root)
      passStage(dir, root, 1)
      for (const exit of [0, undefined, 0, 0]) passStage(dir, root, exit)


      const actual = notesFor(dir)


      assert.equal(load(dir).cycles[load(dir).cycle].id, 'T002')
      assert.deepEqual(actual.map((note) => [note.cycle, note.kind]), [['T001', 'NEEDS_FIX'], ['T001', 'HANDOFF']])
      assert.equal(readFileSync(join(root, '.scratch', '.gitignore'), 'utf8'), '/*\n!/domain/\n')
    })

    it('forgets the notes once the slice is done and keeps the requester material, which is evidence', () => {
      mkdirSync(join(root, '.scratch', 'domain'), { recursive: true })
      writeFileSync(join(root, '.scratch', 'domain', 'rules.md'), 'a rule')
      writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
      writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `a` in `A.kt`\n')
      writeFileSync(join(root, 'A.kt'), 'a')
      init(dir)
      passStage(dir, root)
      passStage(dir, root, 1)
      passStage(dir, root, 0)
      verdict(dir, 'NEEDS_FIX', 'the test hides the rule', root)
      for (const exit of [0, undefined, 0, 0, 0, 0]) passStage(dir, root, exit)


      const actual = load(dir).stage


      assert.equal(actual, 'done')
      assert.deepEqual(notesFor(dir), [])
      assert.equal(existsSync(join(root, '.scratch', '002-x')), false)
      assert.equal(readFileSync(join(root, '.scratch', 'domain', 'rules.md'), 'utf8'), 'a rule')
    })
  })
})

describe('evidence: Red and Green come from the cycle the slice is at', () => {
  let root
  let dir

  const TEST = 'should mark the item as done'

  beforeEach(() => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    mkdirSync(join(root, 'backend', 'src', 'test'), { recursive: true })
    writeFileSync(join(root, 'backend', 'src', 'test', 'MarkTest.kt'), `fun \`${TEST}\`() {}`)
    writeFileSync(join(dir, 'tasks.md'), `### AC-1\n- [ ] T001 Red: \`${TEST}\` in \`MarkTest.kt\`\n`)
    init(dir)
    passStage(dir, root)
  })

  it('refuses Red from a command that does not run the cycle test, so any failing command cannot stand in for it', () => {
    run(dir, 2, 'false', { exec: fakeExec(1, 'AssertionError: expected 1') })


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /Red must come from this cycle's test/.test(error.message))
  })

  it('refuses Red whose failure output never shows the cycle test, so the named test really is the one that failed', () => {
    run(dir, 2, "./gradlew test --tests '*MarkTest*'", { exec: fakeExec(1, 'FAILURE: Build failed with an exception.') })


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /failure output shows it/.test(error.message))
  })

  it('accepts Red when the command names the test file and the failure output shows the test', () => {
    run(dir, 2, "./gradlew test --tests '*MarkTest*'", { exec: fakeExec(1, `MarkTest > ${TEST} FAILED\n    AssertionError`) })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('refuses Green at implementation from a command that does not run the cycle test', () => {
    passStage(dir, root, 1)
    run(dir, 4, 'true', { exec: fakeExec(0, 'ok') })


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /Green must come from this cycle's test/.test(error.message))
  })

  it('locks the reviewed test when tasks.md names only its file name, so a test in a subfolder cannot be bent to pass', () => {
    passStage(dir, root, 1)
    writeFileSync(join(root, 'backend', 'src', 'test', 'MarkTest.kt'), `fun \`${TEST}\`() { assert(true) }`)
    run(dir, 4, "./gradlew test --tests '*MarkTest*'", { exec: fakeExec(0, 'ok') })
    verdict(dir, 'PASS', reviewReport(dir), root)


    const actual = () => advance(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /changed after its Red run/.test(error.message))
  })

  it('reports a finished cycle whose test is gone, so a cycle cannot finish without the test it claims', () => {
    for (const exit of [1, 0, undefined, 0, 0]) passStage(dir, root, exit)
    rmSync(join(root, 'backend', 'src', 'test', 'MarkTest.kt'))


    const actual = check(dir)


    assert.deepEqual(actual, ['T001: MarkTest.kt does not exist, so its finished cycle has no test'])
  })

  it('refuses to finish the slice while a finished cycle test no longer carries its name', () => {
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    writeFileSync(join(root, 'backend', 'src', 'test', 'MarkTest.kt'), 'fun `something else`() {}')
    run(dir, 10, 'check', { exec: fakeExec(0, 'ok') })
    verdict(dir, 'PASS', reviewReport(dir), root)


    const actual = () => advance(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /has no test named/.test(error.message))
  })

  describe('the slice is tidied as a whole, then weighed by mutation once', () => {
    const MUTATION = 'commands:\n  mutation: just mutation-changed\n'
    const reachSliceTidy = (config = MUTATION) => {
      for (const exit of [1, 0, undefined, 0]) passStage(dir, root, exit)
      writeFileSync(join(root, '.harness', 'config.yml'), config)
      lastRefactor(dir, root)
    }
    const lastRefactor = (at, where) => {
      run(at, 7, 'check', { exec: fakeExec(0, 'ok') })
      verdict(at, 'PASS', '', where)
      advance(at)
    }
    const twoTasks = () => {
      const slice = newSlice({ acs: ['AC-1'] })
      for (const name of ['A', 'B']) writeFileSync(join(slice.root, `${name}Test.kt`), `fun \`${name} works\`() {}`)
      writeFileSync(join(slice.dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `A works` in `ATest.kt`\n- [ ] T002 Red: `B works` in `BTest.kt`\n')
      init(slice.dir)
      passStage(slice.dir, slice.root)
      for (const exit of [1, 0, undefined, 0, 0, 1, 0, undefined, 0]) passStage(slice.dir, slice.root, exit)
      lastRefactor(slice.dir, slice.root)
      return slice
    }

    it('stops after the last cycle at the slice tidy, before acceptance', () => {
      reachSliceTidy()


      const actual = load(dir).stage


      assert.equal(actual, 8)
    })

    it('asks for no mutation run at the review of a cycle, so a cycle does not wait for it', () => {
      writeFileSync(join(root, '.harness', 'config.yml'), MUTATION)
      passStage(dir, root, 1)
      passStage(dir, root, 0)


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('refuses the tidy PASS without a green commands.mutation run, so weak tests do not leave the slice', () => {
      reachSliceTidy()


      const actual = () => verdict(dir, 'PASS', '', root)


      assert.throws(actual, (error) => error instanceof SliceError && /slice run <dir> 8 -- "just mutation-changed"/.test(error.message))
    })

    it('sends surviving mutants back to their test when the latest run failed', () => {
      reachSliceTidy()
      run(dir, 8, 'just mutation-changed', { exec: fakeExec(1, 'survived') })


      const actual = () => verdict(dir, 'PASS', '', root)


      assert.throws(actual, (error) => error instanceof SliceError && /exited 1: each surviving mutant goes back to its test, slice handoff <dir> 2/.test(error.message))
    })

    it('moves on to acceptance once commands.mutation ran green on the tidied code', () => {
      reachSliceTidy()
      run(dir, 8, 'just mutation-changed', { exec: fakeExec(0, 'ok') })
      verdict(dir, 'PASS', '', root)


      const actual = advance(dir)


      assert.equal(actual.stage, 9)
    })

    it('asks for no mutation run at drift, so a doc fix never runs it again', () => {
      reachSliceTidy(`${MUTATION}  accept: just test-e2e\n`)
      passSliceTidy(dir, root)
      run(dir, 9, 'just test-e2e', { exec: fakeExec(0, 'ok') })
      verdict(dir, 'PASS', '', root)
      advance(dir)


      const actual = verdict(dir, 'PASS', reviewReport(dir), root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('names the mutation run in the status of the slice tidy until it ran green', () => {
      reachSliceTidy()
      const before = nextStep(load(dir), dir, root).join('\n')
      run(dir, 8, 'just mutation-changed', { exec: fakeExec(0, 'ok') })


      const actual = nextStep(load(dir), dir, root).join('\n')


      assert.match(before, /then once "just mutation-changed"/)
      assert.doesNotMatch(actual, /mutation-changed/)
    })

    it('asks for no mutation run while mutation.mode is off', () => {
      reachSliceTidy(`${MUTATION}mutation:\n  mode: off\n`)


      const actual = verdict(dir, 'PASS', '', root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('passes a slice of one task without a slice review, because its cycle review saw all of it', () => {
      reachSliceTidy('commands:\n  accept: just test-e2e\n')


      const actual = verdict(dir, 'PASS', '', root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('refuses the tidy PASS of a slice with several tasks without the review of the whole slice, so duplicates across cycles are looked for', () => {
      const slice = twoTasks()


      const actual = () => verdict(slice.dir, 'PASS', 'nothing to tidy', slice.root)


      assert.throws(actual, (error) => error instanceof SliceError && /stage-8 PASS records the report of the reviewer/.test(error.message))
    })

    it('tells the reviewer which diff holds the whole slice and what counts as a duplicate', () => {
      const slice = twoTasks()


      const actual = nextStep(load(slice.dir), slice.dir, slice.root).join('\n')


      assert.match(actual, /reviewer, on the whole slice \(git diff .*\.\.HEAD\)/)
      assert.match(actual, /each rule checked or built in more than one place/)
    })

    it('refuses the tidy PASS when the review listed tidy-ups and no builder applied them', () => {
      const slice = twoTasks()


      const actual = () => verdict(slice.dir, 'PASS', 'reviewer: no blocking findings\n**Tidy-ups**: the length rule is checked in two files', slice.root)


      assert.throws(actual, (error) => error instanceof SliceError && /the builder applies them before the mutation run/.test(error.message))
    })

    it('accepts the tidy PASS with the review and the builder report of what it tidied', () => {
      const slice = twoTasks()


      const actual = verdict(slice.dir, 'PASS', 'reviewer: no blocking findings\n**Tidy-ups**: the length rule is checked in two files; builder: one place for the length rule', slice.root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('accepts a slice review that found nothing to tidy', () => {
      const slice = twoTasks()


      const actual = verdict(slice.dir, 'PASS', 'reviewer: no blocking findings, no tidy-ups', slice.root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('lets the tidy remove a test another test of its AC proves, once it is retired with that test named', () => {
      const slice = twoTasks()
      retire(slice.dir, 'T002', '`A works` in ATest.kt')
      rmSync(join(slice.root, 'BTest.kt'))
      passSliceTidy(slice.dir, slice.root)
      passStage(slice.dir, slice.root, 0)


      passStage(slice.dir, slice.root)


      assert.equal(load(slice.dir).stage, 'done')
      assert.deepEqual(check(slice.dir), [])
    })

    it('keeps the record of a retired test, so the pull request shows what the tidy removed', () => {
      const slice = twoTasks()


      const actual = retire(slice.dir, 'T002', '`A works` in ATest.kt')


      assert.deepEqual([actual.verdicts.at(-1).value, actual.verdicts.at(-1).note], ['RETIRE', 'T002: `A works` in ATest.kt'])
    })

    it('refuses to retire the last test of an acceptance criterion', () => {
      reachSliceTidy()


      const actual = () => retire(dir, 'T001', 'nothing')


      assert.throws(actual, (error) => error instanceof SliceError && /last test task of AC-1/.test(error.message))
    })

    it('refuses to retire a test outside the slice tidy, so a cycle cannot drop the test it is judged by', () => {
      passStage(dir, root, 1)


      const actual = () => retire(dir, 'T001', '`other` in OtherTest.kt')


      assert.throws(actual, (error) => error instanceof SliceError && /only at stage 8/.test(error.message))
    })

    it('returns to the slice tidy after a plan handoff from it that added no task', () => {
      reachSliceTidy('commands:\n  accept: just test-e2e\n')
      handoff(dir, 1, 'problem: plan.md names the wrong file ask: correct it done when: plan.md names MarkTest.kt', root)
      verdict(dir, 'PASS', '', root)


      const actual = advance(dir)


      assert.equal(actual.stage, 8)
    })
  })

  describe('tidy-ups from the review go to the builder', () => {
    const reachTidyTests = (report) => {
      passStage(dir, root, 1)
      passStage(dir, root, 0)
      verdict(dir, 'PASS', report, root)
      advance(dir)
      run(dir, 6, 'check', { exec: fakeExec(0, 'ok') })
    }

    it('refuses a stage-6 PASS without the builder when the review listed tidy-ups, so the orchestrator cannot wave them through', () => {
      reachTidyTests('reviewer: no blocking findings\n**Tidy-ups**: split the long test')


      const actual = () => verdict(dir, 'PASS', 'nothing to tidy', root)


      assert.throws(actual, (error) => error instanceof SliceError && /builder applies them/.test(error.message))
    })

    it('accepts the builder report for the tidy-ups', () => {
      reachTidyTests('reviewer: no blocking findings\n**Tidy-ups**: split the long test')


      const actual = verdict(dir, 'PASS', 'builder: split the long test', root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('reads "no tidy-ups needed" as no tidy-ups', () => {
      reachTidyTests('reviewer: no blocking findings; no tidy-ups needed')


      const actual = verdict(dir, 'PASS', 'nothing to tidy', root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('reads "Tidy-ups: nothing" as no tidy-ups', () => {
      reachTidyTests('reviewer: no blocking findings\nTidy-ups: nothing')


      const actual = verdict(dir, 'PASS', 'nothing to tidy', root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('reads "Tidy-ups: there are none" as no tidy-ups', () => {
      reachTidyTests('reviewer: no blocking findings\nTidy-ups: there are none worth a run')


      const actual = verdict(dir, 'PASS', 'nothing to tidy', root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('lets stage 7 pass without the builder once it applied the tidy-ups at stage 6', () => {
      reachTidyTests('reviewer: no blocking findings\n**Tidy-ups**: split the long test')
      verdict(dir, 'PASS', 'builder: split the long test', root)
      advance(dir)
      run(dir, 7, 'check', { exec: fakeExec(0, 'ok') })


      const actual = verdict(dir, 'PASS', 'nothing left', root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })

    it('lets the orchestrator record the tidy stages when the review listed none', () => {
      reachTidyTests('reviewer: no blocking findings\nTidy-ups: none')


      const actual = verdict(dir, 'PASS', 'no tidy-ups', root)


      assert.equal(actual.verdicts.at(-1).value, 'PASS')
    })
  })

  it('refuses the drift PASS on checks run over uncommitted changes, so what was checked is what was committed', () => {
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  check: just lint\n')
    commitAll(root, 'slice')
    writeFileSync(join(root, 'backend', 'src', 'test', 'MarkTest.kt'), `fun \`${TEST}\`() { }`)
    run(dir, 10, 'just lint', { cwd: root, exec: fakeExec(0, 'ok') })


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /on the committed code: commit or restore every change first/.test(error.message))
  })

  it('refuses the drift PASS on checks run while a new product file was never added, so the commit holds every file that was checked', () => {
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  check: just lint\n')
    commitAll(root, 'slice')
    writeFileSync(join(root, 'backend', 'Mark.kt'), 'class Mark\n')
    run(dir, 10, 'just lint', { cwd: root, exec: fakeExec(0, 'ok') })


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /on the committed code: commit or restore every change first/.test(error.message))
  })

  it('accepts the drift PASS once the checks ran on the committed code', () => {
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  check: just lint\n')
    commitAll(root, 'slice')
    run(dir, 10, 'true', { cwd: root, exec: fakeExec(0, 'ok') })
    run(dir, 10, 'just lint', { cwd: root, exec: fakeExec(0, 'ok') })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  describe('a later slice keeps the tests of finished slices', () => {
    const finishFirstAndStartLater = (spec = '') => {
      for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
      run(dir, 10, 'check', { exec: fakeExec(0, 'ok') })
      verdict(dir, 'PASS', reviewReport(dir), root)
      advance(dir)
      const later = join(root, 'specs', '003-y')
      mkdirSync(later, { recursive: true })
      writeFileSync(join(later, 'spec.md'), `${spec}Prerequisites: specs/002-x\n- **AC-1** Given … When … Then …`)
      writeFileSync(join(later, 'brief.md'), '# Brief\n\nValue: people filter their list\n\n## Choices\n- none\n\nConsent: "yes"\n')
      init(later)
      writeFileSync(join(root, 'backend', 'src', 'test', 'MarkTest.kt'), 'fun `something else`() {}')
      return later
    }

    it('reports a finished slice whose test a later slice removed, so a regression guard cannot vanish unnoticed', () => {
      const later = finishFirstAndStartLater()


      const actual = check(later)


      assert.deepEqual(actual, ['002-x T001: MarkTest.kt has no test named "should mark the item as done", so its finished cycle has no test'])
    })

    it('accepts the removal when the later slice retires that task on purpose', () => {
      const later = finishFirstAndStartLater('Retires: 002-x T001\n')


      const actual = check(later)


      assert.deepEqual(actual, [])
    })
  })
})

describe('a cycle per acceptance criterion: the lines of one task ID are one cycle', () => {
  let root
  let dir

  const ALERT = 'shows the alert'
  const RETRY = 'retries the request'

  const writeTasks = (lines) => writeFileSync(join(dir, 'tasks.md'), `### AC-1\n${lines.join('\n')}\n`)
  const runTest = (stage, test, exit) => run(dir, stage, `run-one '${test}'`, { exec: fakeExec(exit, exit ? `${test}: AssertionError: expected 1` : `✓ ${test}`) })

  beforeEach(() => {
    ;({ root, dir } = newSlice({ acs: ['AC-1'] }))
    mkdirSync(join(root, 'web', 'src'), { recursive: true })
    writeFileSync(join(root, 'web', 'src', 'Alert.test.tsx'), `it('${ALERT}')`)
    writeFileSync(join(root, 'web', 'src', 'useMetrics.test.ts'), `it('${RETRY}')`)
    writeFileSync(join(root, '.harness', 'config.yml'), "commands:\n  test_one: run-one '{test}'\n")
    writeTasks([`- [ ] T001 Red: \`${ALERT}\` in \`web/src/Alert.test.tsx\``, `- [ ] T001 Red: \`${RETRY}\` in \`web/src/useMetrics.test.ts\``])
  })

  it('makes one cycle that carries every test of the task ID', () => {
    const actual = init(dir)


    assert.deepEqual(actual.cycles.map((cycle) => [cycle.id, cycle.tests.map(({ test }) => test)]), [['T001', [ALERT, RETRY]]])
  })

  it('refuses Red until every test of the cycle has a failing run, and names the test still missing one', () => {
    init(dir)
    passStage(dir, root)
    runTest(2, ALERT, 1)


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /Red must come from this cycle's test `retries the request`/.test(error.message) && !/shows the alert/.test(error.message))
  })

  it('accepts Red once every test of the cycle has its own failing run', () => {
    init(dir)
    passStage(dir, root)
    runTest(2, ALERT, 1)
    runTest(2, RETRY, 1)


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('moves a test that passes at Red to its own Guard task right after the cycle, and keeps the failing one Red', () => {
    init(dir)
    passStage(dir, root)
    runTest(2, ALERT, 1)
    runTest(2, RETRY, 0)


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.deepEqual(
      [actual.cycles.map((cycle) => [cycle.id, cycle.kind, cycle.tests.map(({ test }) => test)]), readFileSync(join(dir, 'tasks.md'), 'utf8')],
      [
        [['T001', 'red', [ALERT]], ['T001a', 'guard', [RETRY]]],
        `### AC-1\n- [ ] T001 Red: \`${ALERT}\` in \`web/src/Alert.test.tsx\`\n- [ ] T001a Guard: \`${RETRY}\` in \`web/src/useMetrics.test.ts\`\n`,
      ],
    )
  })

  it('never takes a pass from before the test was written for a test that passes at Red', () => {
    rmSync(join(root, 'web', 'src', 'Alert.test.tsx'))
    init(dir)
    passStage(dir, root)
    runTest(2, ALERT, 0)
    runTest(2, RETRY, 1)


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /Red must come from this cycle's test `shows the alert`/.test(error.message))
    assert.equal(load(dir).cycles[0].kind, 'red')
  })

  it('turns a cycle whose every test passes at Red into a Guard that goes on to review', () => {
    init(dir)
    passStage(dir, root)
    runTest(2, ALERT, 0)
    runTest(2, RETRY, 0)
    verdict(dir, 'PASS', reviewReport(dir), root)


    const actual = advance(dir)


    assert.deepEqual([actual.stage, actual.cycles[0].kind, readFileSync(join(dir, 'tasks.md'), 'utf8').match(/T001 Guard/g).length], [5, 'guard', 2])
  })

  it('counts one command for each test it runs, so a file-wide command can be Red for every test in that file', () => {
    writeFileSync(join(root, '.harness', 'config.yml'), "commands:\n  test_one: run-file '{file}'\n")
    writeFileSync(join(root, 'web', 'src', 'Alert.test.tsx'), `it('${ALERT}'); it('${RETRY}')`)
    writeTasks([`- [ ] T001 Red: \`${ALERT}\` in \`web/src/Alert.test.tsx\``, `- [ ] T001 Red: \`${RETRY}\` in \`web/src/Alert.test.tsx\``])
    init(dir)
    passStage(dir, root)
    run(dir, 2, "run-file 'web/src/Alert.test.tsx'", { exec: fakeExec(1, `${ALERT}: AssertionError\n${RETRY}: AssertionError`) })


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('refuses Green while a test of the cycle has no passing run', () => {
    init(dir)
    passStage(dir, root)
    runTest(2, ALERT, 1)
    runTest(2, RETRY, 1)
    verdict(dir, 'PASS', reviewReport(dir), root)
    advance(dir)
    runTest(4, ALERT, 0)


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /Green must come from this cycle's test `retries the request`/.test(error.message))
  })

  it('refuses Green while one test of the cycle fails at its latest run, even after another test passed later', () => {
    init(dir)
    passStage(dir, root)
    runTest(2, ALERT, 1)
    runTest(2, RETRY, 1)
    verdict(dir, 'PASS', reviewReport(dir), root)
    advance(dir)
    runTest(4, ALERT, 0)
    runTest(4, ALERT, 1)
    runTest(4, RETRY, 0)


    const actual = () => verdict(dir, 'PASS', reviewReport(dir), root)


    assert.throws(actual, (error) => error instanceof SliceError && /still fail at their latest run: the cycle test `shows the alert`/.test(error.message))
  })

  it('locks every test file of the cycle from its Red run, so the second test cannot be bent to pass either', () => {
    init(dir)
    passStage(dir, root)
    runTest(2, ALERT, 1)
    runTest(2, RETRY, 1)
    verdict(dir, 'PASS', reviewReport(dir), root)
    advance(dir)
    writeFileSync(join(root, 'web', 'src', 'useMetrics.test.ts'), `it('${RETRY}', () => {})`)
    runTest(4, ALERT, 0)
    runTest(4, RETRY, 0)
    verdict(dir, 'PASS', reviewReport(dir), root)


    const actual = () => advance(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /^web\/src\/useMetrics\.test\.ts changed after its Red run/.test(error.message))
  })

  it('refuses a task ID whose lines mix Red and Guard, so one cycle has one kind', () => {
    writeTasks([`- [ ] T001 Red: \`${ALERT}\` in \`web/src/Alert.test.tsx\``, `- [ ] T001 Guard: \`${RETRY}\` in \`web/src/useMetrics.test.ts\``])


    const actual = () => init(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /T001 mixes red and guard/.test(error.message))
  })

  it('refuses a test line under a heading that names no AC, so no cycle is left without its test', () => {
    writeFileSync(join(dir, 'tasks.md'), `## Phase 3: User Story 1\n- [ ] T001 Red: \`${ALERT}\` in \`web/src/Alert.test.tsx\`\n`)


    const actual = () => init(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /T001 sit under no "### AC-n" heading/.test(error.message))
  })

  it('refuses a task ID whose lines are apart, so one cycle reads as one block', () => {
    writeTasks([`- [ ] T001 Red: \`${ALERT}\` in \`web/src/Alert.test.tsx\``, '- [ ] T002 Red: `b` in `B.test.ts`', `- [ ] T001 Red: \`${RETRY}\` in \`web/src/useMetrics.test.ts\``])


    const actual = () => init(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /T001 lines are not next to each other/.test(error.message))
  })

  it('counts task IDs, not test lines, against the task limits', () => {
    const cycles = [{ id: 'T001', ac: 'AC-1', test: ALERT, tests: [{ test: ALERT }, { test: RETRY }, { test: 'c' }] }]


    const actual = taskCountAdvice(cycles, { tasks_per_ac: 1, tasks_per_slice: 1 })


    assert.equal(actual, null)
  })
})

describe('plan: what a change brings along is planned before consent', () => {
  const COMPANIONS = [{ when: 'ui/src/**', also: ['ui/package.json', 'ui/CHANGELOG.md'], why: 'a visible design-system change bumps its version and changelog' }]
  const GATES = 'human_gates:\n  - "**/package.json"\n'
  const planned = ({ touches, checked = 'none', gates = 'none', featureMap = 'none', config = GATES, companions = COMPANIONS }) => {
    const slice = newSlice({ acs: ['AC-1'] })
    writeRules(slice.root, { companions })
    writeFileSync(join(slice.root, '.harness', 'config.yml'), config)
    writeFileSync(join(slice.dir, 'spec.md'), `Prerequisites: none\nTouches: ${touches}\nChecked: ${checked}\nFeature map: ${featureMap}\nHuman gates: ${gates}\n- **AC-1** Given … When … Then …`)
    if (gates !== 'none') writeFileSync(join(slice.dir, 'brief.md'), '# Brief\n\nValue: people keep track\n\n## Choices\n- none\n\nConsent: "yes"\nOperator check: "fine" (2026-12-04)\n')
    return slice
  }

  it('names the files a change of the design system brings along, so the plan never discovers them mid-cycle', () => {
    const { dir } = planned({ touches: 'ui/src/components/**, frontend/src/pages/**' })


    const actual = planProblems(dir)


    assert.deepEqual(actual, [
      'Touches: ui/src/components/** brings along ui/package.json, ui/CHANGELOG.md (a visible design-system change bumps its version and changelog). Add them to "Touches:" and to the plan, or to "Checked:" when they already fit, with the reason in plan.md.',
    ])
  })

  it('tells a slice that changes what the Codespace is built from to apply it here the same way, and the others nothing', () => {
    const building = planned({ touches: '.devcontainer/devcontainer.json, .harness/toolchain.yml, docker-compose.yaml' })
    const other = planned({ touches: 'ui/src/components/**' })


    const actual = codespaceBuildNote(building.dir)


    assert.match(actual, /\.devcontainer\/devcontainer\.json, \.harness\/toolchain\.yml changes what the Codespace is built from/)
    assert.match(actual, /same commands .*never by hand; start asks for the rebuild before the next run/)
    assert.equal(codespaceBuildNote(other.dir), '')
  })

  it('names the commands.test_one entry a test outside every package needs, so the human gate is asked with the consent', () => {
    const { dir } = planned({ touches: 'scripts/**', config: OTHER_PACKAGE })
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `greets` in `scripts/greet.test.mjs`\n')


    const actual = testCommandProblems(dir).join('\n')


    assert.match(actual, /^T001: scripts\/greet\.test\.mjs is in no package of commands\.test_one; commands\.test_one\.scripts is missing.*human gate.*Operator check/)
  })

  it('counts one test_one command for every test, an empty test_one, or the package that holds the file as covering it', () => {
    const configs = ["commands:\n  test_one: run-one '{test}'\n", 'commands:\n  test_one: {}\n', OTHER_PACKAGE]
    const slices = configs.map((config) => planned({ touches: 'backend/**', config }))
    for (const { dir } of slices) writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `greets` in `backend/src/GreetTest.kt`\n')


    const actual = slices.map(({ dir }) => testCommandProblems(dir))


    assert.deepEqual(actual, [[], [], []])
  })

  it('names a human gate the plan reaches but the spec does not, so the requester answers it together with the consent', () => {
    const { dir } = planned({ touches: 'ui/src/**, ui/package.json, ui/CHANGELOG.md' })


    const actual = planProblems(dir)


    assert.deepEqual(actual, [
      'Human gates: ui/package.json is a human gate (**/package.json in .harness/config.yml). Name it on "Human gates:", explain it in the brief in plain words and ask the requester with the consent (Operator check:).',
    ])
  })

  it('tells a slice whose re-plan reaches a gate approved for the whole feature to go on without a new question', () => {
    const { dir } = planned({ touches: 'ui/src/**, ui/package.json, ui/CHANGELOG.md' })
    writeFileSync(join(dir, 'brief.md'), '# Brief\n\nValue: people keep track\n\n## Human gates touched\n- `**/package.json`\n\n## Choices\n- none\n\nConsent: "yes"\nOperator check: "yes, for every slice" (2026-12-06)\n')


    const actual = planProblems(dir)


    assert.equal(actual.length, 1)
    assert.match(actual[0], /ui\/package\.json reaches the human gate \*\*\/package\.json, which the requester already approved for this feature .*no new question/)
  })

  it('refuses the alignment PASS of a re-plan that reaches an unnamed gate, so a gate found at stage 1 is never changed without its answer', () => {
    const { dir, root } = planned({ touches: 'ui/src/**, ui/package.json, ui/CHANGELOG.md', gates: '**/package.json' })
    init(dir)
    writeFileSync(join(dir, 'spec.md'), readFileSync(join(dir, 'spec.md'), 'utf8').replace('Human gates: **/package.json', 'Human gates: none'))


    const actual = () => verdict(dir, 'PASS', '', root)


    assert.throws(actual, (error) => error instanceof SliceError && /spec\.md \(slice plan .*ui\/package\.json is a human gate/s.test(error.message))
  })

  it('accepts a plan that lists what it brings along and names its gates', () => {
    const { dir } = planned({ touches: 'ui/src/**, ui/package.json, ui/CHANGELOG.md', gates: '**/package.json' })


    const actual = planProblems(dir)


    assert.deepEqual(actual, [])
  })

  it('names a human gate that a glob on Touches reaches, so a gated file under it is asked with the consent', () => {
    const gate = 'human_gates:\n  - "**/build.gradle.kts"\n'
    const slices = ['none', '**/build.gradle.kts'].map((gates) => planned({ touches: 'backend/**', gates, config: gate }))
    for (const { root } of slices) {
      mkdirSync(join(root, 'backend'), { recursive: true })
      writeFileSync(join(root, 'backend', 'build.gradle.kts'), '')
    }


    const actual = slices.map(({ dir }) => planProblems(dir))


    assert.deepEqual(actual, [
      ['Human gates: backend/** reaches the human gate **/build.gradle.kts (.harness/config.yml). Name it on "Human gates:", explain it in the brief in plain words and ask the requester with the consent (Operator check:).'],
      [],
    ])
  })

  it('asks for the folder of a test named without it when no single file has that name, so the package that runs it is known', () => {
    const { dir } = planned({ touches: 'backend/**', config: OTHER_PACKAGE })
    writeFileSync(join(dir, 'tasks.md'), '### AC-1\n- [ ] T001 Red: `greets` in `GreetTest.kt`\n')


    const actual = testCommandProblems(dir)


    assert.deepEqual(actual, ['T001: GreetTest.kt matches no file in the repository, so the package of commands.test_one that runs it is unknown: write its path from the repository root in tasks.md'])
  })

  it('asks a user-visible slice to update the feature map in its plan, so drift does not find it stale at the end', () => {
    const { dir } = planned({ touches: 'frontend/src/pages/**', featureMap: 'HOME-01', config: 'paths:\n  feature_map: docs/FEATURE_MAP.md\n' })


    const actual = planProblems(dir)


    assert.deepEqual(actual, ['Feature map: HOME-01 changes a journey, so the plan updates docs/FEATURE_MAP.md. Add it to "Touches:" and to the plan.'])
  })

  it('reads an empty header as empty, never as the next line, so a slice without a journey is not asked for the feature map', () => {
    const { dir } = planned({ touches: 'backend/src/**' })
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\nTouches: backend/src/**\nHuman gates: none\nFeature map:\n\n## Users and value\n- **AC-1** Given … When … Then …')


    const actual = planProblems(dir)


    assert.deepEqual(actual, [])
  })

  const leaveTemporary = (root, line) => {
    mkdirSync(join(root, 'specs', '001-y'), { recursive: true })
    writeFileSync(join(root, 'specs', '001-y', 'spec.md'), `Prerequisites: none\nTemporary: ${line}\n- **AC-1** Given … When … Then …`)
  }

  it('makes the named slice plan to take out what an earlier slice left there for it, so a stand-in never outlives the feature', () => {
    const { root, dir } = planned({ touches: 'backend/**' })
    leaveTemporary(root, 'justfile until 002-x')


    const actual = [planProblems(dir), planProblems(planned({ touches: 'backend/**, justfile' }).dir)]


    assert.match(actual[0].join('\n'), /001-y left temporary code in justfile for this slice to take out/)
    assert.deepEqual(actual[1], [])
  })

  it('refuses a Temporary line that names no other slice of the feature, so nobody is left to take it out', () => {
    const { root } = planned({ touches: 'backend/**' })
    leaveTemporary(root, 'justfile until 009-nowhere')


    const actual = planProblems(join(root, 'specs', '001-y'))


    assert.match(actual.join('\n'), /009-nowhere is not another slice of this feature/)
  })

  it('checks a Temporary line the plan adds after the slice started, so a stand-in decided while planning is tracked too', () => {
    const { root, dir } = planned({ touches: 'backend/**' })
    mkdirSync(join(root, 'specs', '001-y'), { recursive: true })
    writeFileSync(join(root, 'specs', '001-y', 'spec.md'), 'Prerequisites: none\n- **AC-1** Given … When … Then …')
    init(dir)
    rmSync(join(root, '.harness', 'config.yml'))
    writeFileSync(join(dir, 'spec.md'), readFileSync(join(dir, 'spec.md'), 'utf8').replace('Prerequisites: none', 'Prerequisites: none\nTemporary: justfile until 009-nowhere'))


    const actual = () => passStage(dir, root)


    assert.throws(actual, /009-nowhere is not another slice of this feature/)
  })

  it('refuses the drift PASS while the stand-in left for this slice is untouched, even on Checked', () => {
    const { root, dir } = planned({ touches: 'backend/**, justfile', checked: 'justfile' })
    leaveTemporary(root, 'justfile until 002-x')
    writeFileSync(join(root, 'justfile'), 'lint:\n  echo skipped\n')
    commitAll(root, 'base')
    init(dir)
    rmSync(join(root, '.harness', 'config.yml'))
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /justfile still holds what 001-y left for this slice to take out/)


    writeFileSync(join(root, 'justfile'), 'lint:\n  eslint .\n')
    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('refuses to start a slice whose plan leaves out what it brings along', () => {
    const { dir } = planned({ touches: 'ui/src/**' })


    const actual = () => init(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /brings along ui\/package.json/.test(error.message))
  })

  it('refuses the drift PASS while a planned companion was never changed, so the plan is carried out and not only written', () => {
    const { root, dir } = planned({ touches: 'ui/src/**, ui/package.json, ui/CHANGELOG.md', gates: '**/package.json' })
    mkdirSync(join(root, 'ui', 'src'), { recursive: true })
    writeFileSync(join(root, 'ui', 'package.json'), '{"version":"0.1.0"}')
    writeFileSync(join(root, 'ui', 'CHANGELOG.md'), '# Changelog\n')
    commitAll(root, 'base')
    init(dir)
    rmSync(join(root, '.harness', 'config.yml'))
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    writeFileSync(join(root, 'ui', 'package.json'), '{"version":"0.1.1"}')
    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /ui\/CHANGELOG.md is planned in "Touches:" but did not change/)


    writeFileSync(join(root, 'ui', 'CHANGELOG.md'), '# Changelog\n\n## 0.1.1\n- shows the cards\n')
    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('lets a companion that already fits stay unchanged once it is on Checked, so the plan and drift checks never contradict each other', () => {
    const { root, dir } = planned({ touches: 'ui/src/**, ui/package.json', checked: 'ui/CHANGELOG.md', gates: '**/package.json' })
    mkdirSync(join(root, 'ui', 'src'), { recursive: true })
    writeFileSync(join(root, 'ui', 'package.json'), '{"version":"0.1.0"}')
    writeFileSync(join(root, 'ui', 'CHANGELOG.md'), '# Changelog\n')
    commitAll(root, 'base')
    assert.deepEqual(planProblems(dir), [])
    init(dir)
    rmSync(join(root, '.harness', 'config.yml'))
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    writeFileSync(join(root, 'ui', 'package.json'), '{"version":"0.1.1"}')


    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })

  it('refuses the drift PASS while a doc on Touches never changed, so the docs follow the code', () => {
    const { root, dir } = planned({ touches: 'backend/**, docs/DOMAIN.md' })
    mkdirSync(join(root, 'docs'), { recursive: true })
    writeFileSync(join(root, 'docs', 'DOMAIN.md'), '# Domain\n')
    commitAll(root, 'base')
    init(dir)
    rmSync(join(root, '.harness', 'config.yml'))
    passStage(dir, root)
    for (const exit of [1, 0, undefined, 0, 0, 0]) passStage(dir, root, exit)
    assert.throws(() => verdict(dir, 'PASS', reviewReport(dir), root), /docs\/DOMAIN.md is planned in "Touches:" but did not change/)


    writeFileSync(join(root, 'docs', 'DOMAIN.md'), '# Domain\n\n- a done task stays done\n')
    const actual = verdict(dir, 'PASS', reviewReport(dir), root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })
})

describe('guard: the loop corrects itself while the agent works', () => {
  const withTasks = (dir, tasks) => writeFileSync(join(dir, 'tasks.md'), tasks)
  const withHumanGates = (root) => {
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'human_gates:\n  - "**/db/migration/**"\n  - ".github/workflows/**"\n  - "**/package.json"\n\nlimits:\n  review_rounds: 2\n')
  }

  it('refuses a human-gate change in a slice whose brief has no operator check, so a person sees it before it lands', () => {
    const { root, dir } = newSlice()
    withHumanGates(root)
    init(dir)
    passStage(dir, root)


    const actual = guard(root, { staged: ['backend/databases/src/main/resources/db/migration/V4__add.sql', 'ui/package.json'] })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /V4__add\.sql, ui\/package\.json: a human gate/)
    assert.match(actual[0], /Operator check:/)
  })

  it('reads a human gate however it is quoted, so no gated file slips through', () => {
    const { root, dir } = newSlice()
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), "human_gates:\n  - '**/package.json'\n  - .github/workflows/**\n")
    init(dir)
    passStage(dir, root)


    const actual = guard(root, { staged: ['ui/package.json', '.github/workflows/ci.yml'] })


    assert.match(actual[0], /ui\/package\.json, \.github\/workflows\/ci\.yml: a human gate/)
  })

  it('refuses human gates it cannot read as a list of globs, rather than skipping them', () => {
    const { root, dir } = newSlice()
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'human_gates: none\n')
    init(dir)
    passStage(dir, root)


    const actual = () => guard(root, { staged: ['ui/package.json'] })


    assert.throws(actual, (error) => error instanceof SliceError && /human_gates .* must be a list/.test(error.message))
  })

  it('lets a human-gate change land once the brief records the operator check', () => {
    const { root, dir } = newSlice()
    withHumanGates(root)
    writeFileSync(join(dir, 'brief.md'), '# Brief\n\nValue: people keep track\n\n## Choices\n- none\n\nConsent: "yes"\nOperator check: "the new column is fine" (2026-11-29)\n')
    writeFileSync(join(dir, 'spec.md'), `${readFileSync(join(dir, 'spec.md'), 'utf8')}\nTouches: backend/**/db/migration/**\n`)
    init(dir)
    passStage(dir, root)


    const actual = guard(root, { staged: ['backend/databases/src/main/resources/db/migration/V4__add.sql'] })


    assert.deepEqual(actual, [])
  })

  it('lets a later slice change a gated file on the operator check of the feature brief its consent points at', () => {
    const { root, dir } = newSlice()
    withHumanGates(root)
    writeFileSync(join(dir, 'brief.md'), '# Brief\n\nValue: people keep track\n\n## Slices\n- specs/002-x\n- specs/003-y\n\n## Choices\n- none\n\nConsent: "yes"\nOperator check: "the new column is fine" (2026-11-29)\n')
    const later = join(root, 'specs', '003-y')
    mkdirSync(later, { recursive: true })
    writeFileSync(join(later, 'spec.md'), 'Prerequisites: specs/002-x\nTouches: backend/**/db/migration/**\n- **AC-1** Given … When … Then …')
    writeFileSync(join(later, 'brief.md'), '# Brief\n\nValue: people filter their list\n\nConsent: see specs/002-x/brief.md\n')
    init(dir)
    save(dir, { ...load(dir), stage: 'done' })
    init(later)
    passStage(later, root)


    const actual = guard(root, { staged: ['backend/databases/src/main/resources/db/migration/V4__add.sql'] })


    assert.deepEqual(actual, [])
  })

  it('refuses to start a slice that names a human gate before the requester answered it, so the gate never stops a cycle', () => {
    const { dir } = newSlice()
    writeFileSync(join(dir, 'spec.md'), `${readFileSync(join(dir, 'spec.md'), 'utf8')}\nHuman gates: .github/workflows/**\n`)


    const actual = () => init(dir)


    assert.throws(actual, (error) => error instanceof SliceError && /Operator check:/.test(error.message))
  })

  it('takes the unfilled brief template as neither consent nor operator check', () => {
    const { root, dir } = newSlice()
    withHumanGates(root)
    writeFileSync(join(dir, 'spec.md'), 'Prerequisites: none\nTouches: .github/workflows/ci.yml\n- **AC-1** Given … When … Then …\n')
    writeFileSync(join(dir, 'brief.md'), readFileSync(new URL('../skills/harness-loop/brief-template.md', import.meta.url), 'utf8'))


    const actual = [() => init(dir), guard(root, { staged: ['.github/workflows/ci.yml'] })]


    assert.throws(actual[0], /Consent: holds the requester's literal words/)
    assert.match(actual[1].join('\n'), /ci\.yml: a human gate/)
  })

  it('keeps a gate closed when the operator check belongs to a slice that does not touch it', () => {
    const { root, dir } = newSlice()
    withHumanGates(root)
    writeFileSync(join(dir, 'brief.md'), '# Brief\n\nValue: people keep track\n\n## Choices\n- none\n\nConsent: "yes"\nOperator check: "the new column is fine" (2026-11-29)\n')
    init(dir)
    passStage(dir, root)


    const actual = guard(root, { staged: ['.github/workflows/ci.yml'] })


    assert.match(actual.join('\n'), /ci\.yml: a human gate/)
  })

  const gitIn = (root, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8' })
  const withPlugin = (root, version) => writeFileSync(join(root, '.harness', 'config.yml'), `plugin: ${version}\nhuman_gates:\n  - ".github/workflows/**"\n`)
  const harnessUpdate = () => {
    const root = mkdtempSync(join(tmpdir(), 'slice-'))
    mkdirSync(join(root, '.harness'), { recursive: true })
    mkdirSync(join(root, '.github', 'workflows'), { recursive: true })
    mkdirSync(join(root, 'specs'), { recursive: true })
    withPlugin(root, '0.0.1')
    commitAll(root, 'harness')
    gitIn(root, 'checkout', '-qb', 'update')
    withPlugin(root, '0.0.2')
    writeFileSync(join(root, '.github', 'workflows', 'copilot-setup-steps.yml'), 'name: setup\n')
    writeFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'name: ci\n')
    gitIn(root, 'add', '-A')
    return root
  }

  it('lets a harness update change the gated files the install writes on a branch with no feature slice', () => {
    const root = mkdtempSync(join(tmpdir(), 'slice-'))
    mkdirSync(join(root, 'specs'), { recursive: true })
    withHumanGates(root)


    const actual = guard(root, { staged: ['.github/workflows/copilot-setup-steps.yml', '.harness/config.yml'] })


    assert.deepEqual(actual, [])
  })

  it('keeps every other gated file closed in a commit that bumps plugin:, so a harness update carries no unapproved change', () => {
    const root = harnessUpdate()


    const actual = guard(root, { staged: ['.harness/config.yml', '.github/workflows/copilot-setup-steps.yml', '.github/workflows/ci.yml'] })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /^\.github\/workflows\/ci\.yml: a human gate/)
  })

  it('checks the files a pull request changes with the same rules, so CI catches what skipped the commit hook', () => {
    const root = harnessUpdate()
    gitIn(root, 'commit', '-qm', 'update')


    const actual = guard(root, rangeState(root, 'main..update'))


    assert.equal(actual.length, 1)
    assert.match(actual[0], /^\.github\/workflows\/ci\.yml: a human gate/)
  })

  it('lets a pull request carry the product code of a slice it took past align, though the slice has moved on since', () => {
    const { root, dir } = newSlice()
    gitIn(root, 'init', '-q', '-b', 'main')
    gitIn(root, 'add', '.harness')
    gitIn(root, 'commit', '-qm', 'harness')
    gitIn(root, 'checkout', '-qb', 'feature')
    init(dir)
    passStage(dir, root)
    mkdirSync(join(root, 'backend'), { recursive: true })
    writeFileSync(join(root, 'backend', 'App.kt'), 'fun main() = Unit\n')
    gitIn(root, 'add', '-A')
    gitIn(root, 'commit', '-qm', 'feature')


    const actual = guard(root, rangeState(root, 'main..feature'))


    assert.deepEqual(actual, [])
  })

  const finishedFeature = (gates) => {
    const { root, dir } = newSlice()
    writeFileSync(join(root, '.harness', 'config.yml'), `plugin: 0.0.1\nhuman_gates:\n${gates.map((gate) => `  - "${gate}"`).join('\n')}\n`)
    gitIn(root, 'init', '-q', '-b', 'main')
    gitIn(root, 'add', '.harness')
    gitIn(root, 'commit', '-qm', 'harness')
    gitIn(root, 'checkout', '-qb', 'feature')
    init(dir)
    save(dir, { ...load(dir), stage: 'done' })
    return root
  }

  it('keeps install-written gated files closed in a pull request whose slices are all done, unless it is a harness release', () => {
    const root = finishedFeature(['.harness/config.yml'])
    writeFileSync(join(root, '.harness', 'config.yml'), 'plugin: 0.0.1\nhuman_gates:\n  - ".harness/config.yml"\nlimits:\n  review_rounds: 99\n')
    gitIn(root, 'add', '-A')
    gitIn(root, 'commit', '-qm', 'feature')


    const actual = guard(root, rangeState(root, 'main..feature'))


    assert.match(actual.join('\n'), /\.harness\/config\.yml: a human gate/)
  })

  it('checks a pull request against the gates of its base too, so it cannot drop a gate and change the file in one go', () => {
    const root = finishedFeature(['.harness/config.yml', '.github/workflows/**'])
    writeFileSync(join(root, '.harness', 'config.yml'), 'plugin: 0.0.2\nhuman_gates:\n  - ".harness/config.yml"\n')
    mkdirSync(join(root, '.github', 'workflows'), { recursive: true })
    writeFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'name: ci\n')
    gitIn(root, 'add', '-A')
    gitIn(root, 'commit', '-qm', 'feature')


    const actual = guard(root, rangeState(root, 'main..feature'))


    assert.match(actual.join('\n'), /\.github\/workflows\/ci\.yml: a human gate/)
  })

  it('refuses the fetched reference in a commit with the fix that applies, never as a human gate', () => {
    const root = mkdtempSync(join(tmpdir(), 'slice-'))
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'human_gates:\n  - ".harness/**"\n')


    const actual = guard(root, { staged: ['.harness/reference/harness.manifest.yml', '.harness/reference/stack/pack.json'] })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /^\.harness\/reference\/ \(2 files\): .*git rm -r -q --cached \.harness\/reference/)
  })

  it('refuses a range it cannot read, rather than checking nothing', () => {
    const root = harnessUpdate()


    const actual = () => rangeState(root, 'main...nowhere')


    assert.throws(actual, (error) => error instanceof SliceError && /--range <base>\.\.<head>/.test(error.message))
  })

  it('lets the files install writes be fitted in a later commit while no slice runs, so adoption can finish its config', () => {
    const root = mkdtempSync(join(tmpdir(), 'slice-'))
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'human_gates:\n  - .harness/config.yml\n  - ".github/workflows/**"\n')


    const actual = guard(root, { staged: ['.harness/config.yml', '.github/workflows/ci.yml'] })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /^\.github\/workflows\/ci\.yml: a human gate/)
  })

  it('refuses a gated file on a branch with no feature slice when it is not a harness install or update', () => {
    const root = mkdtempSync(join(tmpdir(), 'slice-'))
    mkdirSync(join(root, 'specs'), { recursive: true })
    withHumanGates(root)


    const actual = guard(root, { staged: ['.github/workflows/ci.yml'] })


    assert.match(actual.join('\n'), /ci\.yml: a human gate/)
  })


  it('names the way back when product code comes after its slice left the stages that write code', () => {
    const { root, dir } = newSlice()
    init(dir)
    save(dir, { ...load(dir), stage: 10 })


    const actual = guard(root, { staged: ['backend/src/main/kotlin/App.kt'] })


    assert.match(actual[0], /specs\/002-x is at stage 10, past the stages that write code.*slice handoff specs\/002-x 1 .*slice handoff specs\/002-x 2 /)
  })

  it('lets the drift stage commit formal models, contracts and mocks, and still refuses product source there', () => {
    const { root, dir } = newSlice()
    init(dir)
    save(dir, { ...load(dir), stage: 10 })


    const actual = guard(root, { staged: ['formal/tla/Order.tla', 'contracts/api.yaml', 'frontend/src/mocks/handlers.ts', 'backend/src/main/kotlin/App.kt'] })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /^backend\/src\/main\/kotlin\/App\.kt: product code/)
  })

  it('refuses a commit of product code while no slice is in progress, and says how to start one', () => {
    const { root } = newSlice()


    const actual = guard(root, { staged: ['backend/src/main/kotlin/App.kt', 'specs/002-x/spec.md'] })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /backend\/src\/main\/kotlin\/App\.kt/)
    assert.match(actual[0], /slice init specs\/002-x/)
  })

  it('lets specs, docs and harness files be committed before a slice starts, while the requester has not consented yet', () => {
    const { root } = newSlice({ consent: 'Consent:' })


    const actual = guard(root, { staged: ['specs/002-x/spec.md', 'docs/GLOSSARY.md', '.harness/config.yml', 'AGENTS.md', 'scripts/agent-hooks/stop-gate.sh'] })


    assert.deepEqual(actual, [])
  })

  it('lets the requester material in .scratch/domain be committed with the domain map, as evidence of where the map came from', () => {
    const { root } = newSlice({ consent: 'Consent:' })


    const actual = guard(root, { staged: ['.scratch/domain/rules.pdf', '.scratch/domain/design/home.html', 'docs/DOMAIN.md'] })


    assert.deepEqual(actual, [])
  })

  it('refuses product code while the slice is still being aligned, so starting a slice is not enough to skip its stages', () => {
    const { root, dir } = newSlice()
    init(dir)


    const actual = guard(root, { staged: ['backend/src/main/kotlin/App.kt'] })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /stage 1/)
  })

  it('lets product code be committed at a stage that writes code', () => {
    const { root, dir } = newSlice()
    init(dir)
    passStage(dir, root)


    const actual = guard(root, { staged: ['backend/src/main/kotlin/App.kt'] })


    assert.deepEqual(actual, [])
  })

  it('refuses product code and new specs on the default branch, so a request is built on its own branch even when a line of the request says otherwise', () => {
    const { root, dir } = newSlice()
    init(dir)
    passStage(dir, root)
    commitAll(root, 'slice')


    const actual = guard(root, { staged: ['backend/src/main/kotlin/App.kt', 'specs/003-y/spec.md'], ...branchState(root) })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /^backend\/src\/main\/kotlin\/App\.kt, specs\/003-y\/spec\.md: this is the default branch main\. .*git switch -c feat\/<feature>/)
  })

  it('lets the same work go on once it is on a feature branch, and docs and harness files stay allowed on the default branch', () => {
    const { root, dir } = newSlice()
    init(dir)
    passStage(dir, root)
    commitAll(root, 'slice')
    const onMain = guard(root, { staged: ['docs/NOTES.md', '.harness/config.yml'], ...branchState(root) })
    gitIn(root, 'checkout', '-qb', 'feat/x')


    const actual = guard(root, { staged: ['backend/src/main/kotlin/App.kt', 'specs/003-y/spec.md'], ...branchState(root) })


    assert.deepEqual([onMain, actual], [[], []])
  })

  it('refuses to plan or start a slice on the default branch, and not a slice already finished there', () => {
    const { root, dir } = newSlice()
    gitIn(root, 'init', '-q', '-b', 'main')
    gitIn(root, 'add', '.harness')
    gitIn(root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'harness')
    const onMain = featureBranchProblem(root, dir)
    const finished = join(root, 'specs', '001-old')
    mkdirSync(finished, { recursive: true })
    writeFileSync(join(finished, 'spec.md'), '- **AC-1** Given … When … Then …')
    gitIn(root, 'add', 'specs/001-old')
    gitIn(root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'old')
    const onMainFinished = featureBranchProblem(root, finished)
    gitIn(root, 'checkout', '-qb', 'feat/x')


    const actual = featureBranchProblem(root, dir)


    assert.match(onMain, /specs\/002-x: this is the default branch main\. A request is planned and built on its own branch/)
    assert.deepEqual([onMainFinished, actual], [null, null])
  })

  it('names the slice that has neither consent nor state when its code is staged, not a finished slice beside it', () => {
    const { root, dir } = newSlice({ consent: '## Choices\n- none' })
    const finished = join(root, 'specs', '001-old')
    mkdirSync(finished, { recursive: true })
    writeFileSync(join(finished, 'spec.md'), '- **AC-1** Given … When … Then …')
    writeFileSync(join(finished, 'brief.md'), '## Choices\n- none\n\nConsent: "yes"\n')
    save(finished, { stage: 'done', cycle: 0, cycles: [] })


    const actual = guard(root, { staged: ['src/App.kt'] })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /specs\/002-x has no slice state and no consent yet: .*slice init specs\/002-x/)
    assert.doesNotMatch(actual[0], /001-old/)
  })

  it('finds a consented slice with open tasks and no slice state, so the agent starts it before it stops', () => {
    const { root, dir } = newSlice()
    withTasks(dir, '- [ ] T001 Red: `should do it` in `AppTest.kt`\n')


    const actual = guard(root)


    assert.deepEqual(actual, ['specs/002-x: consented with open tasks but has no slice state. Run: slice init specs/002-x, then follow slice-pipeline stage by stage.'])
  })

  it('looks only at slices this branch adds, so slices already merged into the default branch never point the agent elsewhere', () => {
    const { root, dir } = newSlice()
    withTasks(dir, '- [ ] T001 Red: `should do it` in `AppTest.kt`\n')
    const merged = join(root, 'specs', '001-old')
    mkdirSync(merged, { recursive: true })
    writeFileSync(join(merged, 'spec.md'), '- **AC-1** Given … When … Then …')
    writeFileSync(join(merged, 'brief.md'), '## Choices\n- none\n\nConsent: "yes"\n')
    withTasks(merged, '- [ ] T001 Red: `left unticked` in `OldTest.kt`\n')


    const actual = guard(root, { staged: ['src/App.kt'], onBase: (name) => name === '001-old' })


    assert.equal(actual.length, 2)
    assert.ok(actual.every((problem) => !problem.includes('001-old')))
    assert.match(actual[1], /Run: slice init specs\/002-x/)
  })

  it('guards the default branch too, because the loop builds every feature on its own branch', () => {
    const { root, dir } = newSlice()
    withTasks(dir, '- [ ] T001 Red: `should do it` in `AppTest.kt`\n')
    commitAll(root, 'slice')


    const actual = guard(root, { staged: ['backend/src/main/kotlin/App.kt'], ...branchState(root) })


    assert.match(actual.join('\n'), /App\.kt: product code/)
  })

  it('leaves alone a finished slice from before the loop, whose tasks are all ticked', () => {
    const { root, dir } = newSlice()
    withTasks(dir, '- [x] T001 Red: `should do it` in `AppTest.kt`\n')


    const actual = guard(root)


    assert.deepEqual(actual, [])
  })

  it('lets a repository that hosts the harness commit its own harness files without a slice, as declared in paths.harness_source', () => {
    const { root } = newSlice()
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'paths:\n  specs: specs\n  harness_source: [plugins/harness-kit, scripts/check-plugin.py] # the harness itself\n')


    const actual = guard(root, { staged: ['plugins/harness-kit/skills/x/scripts/x.mjs', 'scripts/check-plugin.py'] })


    assert.deepEqual(actual, [])
  })

  it('still asks for a slice for product code next to the declared harness files', () => {
    const { root } = newSlice()
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'paths:\n  harness_source: [plugins/harness-kit]\n')


    const actual = guard(root, { staged: ['plugins/harness-kit/x.mjs', 'backend/src/main/kotlin/App.kt'] })


    assert.equal(actual.length, 1)
    assert.match(actual[0], /^backend\/src\/main\/kotlin\/App\.kt: product code/)
  })

  it('lets the install commit through in a repository with no commits yet, because it only writes harness files', () => {
    const root = mkdtempSync(join(tmpdir(), 'guard-'))
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
    withHumanGates(root)


    const actual = guard(root, { staged: ['.harness/config.yml', '.github/workflows/copilot-setup-steps.yml', 'AGENTS.md'], ...branchState(root) })


    assert.deepEqual(actual, [])
  })

  it('treats the repository setup files at the root as setup, not product code', () => {
    const { root } = newSlice()


    const actual = guard(root, { staged: ['.gitignore', '.env.template', '.gitleaks.toml'] })


    assert.deepEqual(actual, [])
  })
})

describe('handoff after the cycle started', () => {
  const MEMO = 'problem: the test checks the wrong count. ask: assert the owner count. done when: the test fails for the missing count.'
  const atImplementation = () => {
    const { root, dir } = newSlice({ acs: ['AC-1'] })
    commitAll(root, 'base')
    init(dir)
    passStage(dir, root)
    passStage(dir, root, 1)
    return { root, dir }
  }

  it('refuses a handoff while implementation committed since the cycle started is still there', () => {
    const { root, dir } = atImplementation()
    writeFileSync(join(root, 'Counter.kt'), 'class Counter {\n    fun count(owner: String): Int {\n        if (owner.isEmpty()) return 0\n        return 1\n    }\n}\n')
    commitAll(root, 'implementation')


    const actual = () => handoff(dir, 2, MEMO, root)


    assert.throws(actual, (error) => error instanceof SliceError && /Restore your own change/.test(error.message) && /Counter\.kt/.test(error.message))
  })

  it('starts the cycle again from the current commit after a handoff to the test author', () => {
    const { root, dir } = atImplementation()
    mkdirSync(join(root, 'docs'), { recursive: true })
    writeFileSync(join(root, 'docs', 'note.md'), 'note\n')
    commitAll(root, 'docs')


    handoff(dir, 2, MEMO, root)


    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim()
    assert.equal(load(dir).cycles[load(dir).cycle].startedAt, head)
  })
})

describe('repositoryRoot: the CLI reads the configuration of the repository it runs in', () => {
  it('finds the repository root from a folder inside it', () => {
    const repo = mkdtempSync(join(tmpdir(), 'slice-root-'))
    spawnSync('git', ['init', '-q'], { cwd: repo })
    mkdirSync(join(repo, 'frontend'))


    const actual = repositoryRoot(join(repo, 'frontend'))


    assert.equal(realpathSync(actual), realpathSync(repo))
  })
})

describe('config values', () => {
  it('reads a key from its own section, even when another section has the same key first', () => {
    const root = mkdtempSync(join(tmpdir(), 'config-'))
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  test_one:\n    ui: cd ui && bunx vitest run {file}\n\npaths:\n  ui: [web, design] # UI roots\n')


    const actual = readUiPaths(root)


    assert.deepEqual(actual, ['web', 'design'])
  })

  it('names only the test_one command of the root that holds the cycle file, with the file path inside that root, so the next step is one command that finds it', () => {
    const root = mkdtempSync(join(tmpdir(), 'config-'))
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'product:\n  roots:\n    api: backend\n    web: frontend\ncommands:\n  test_one:\n    api: cd backend && gradle test --tests {test}\n    web: cd frontend && vitest run {file}\n')
    const cycle = { test: 't', file: 'frontend/src/a.test.ts' }


    const actual = [cycleTestCommands(root, cycle, true), cycleTestCommands(root, cycle).length]


    assert.deepEqual(actual, [['cd frontend && vitest run src/a.test.ts'], 2])
  })

  it('keeps the whole path in {file} when the command runs from the repository root, so the runner still finds the file', () => {
    const root = mkdtempSync(join(tmpdir(), 'config-'))
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  test_one:\n    scripts: node --test {file}\n')


    const actual = cycleTestCommands(root, { test: 't', file: 'scripts/a.test.mjs' }, true)


    assert.deepEqual(actual, ['node --test scripts/a.test.mjs'])
  })

  it('finds the folder of a test named without it, so only the command of its package runs it', () => {
    const root = mkdtempSync(join(tmpdir(), 'config-'))
    mkdirSync(join(root, '.harness'), { recursive: true })
    mkdirSync(join(root, 'frontend', 'src'), { recursive: true })
    writeFileSync(join(root, 'frontend', 'src', 'a.test.ts'), "it('t')")
    writeFileSync(join(root, '.harness', 'config.yml'), 'product:\n  roots:\n    api: backend\n    web: frontend\ncommands:\n  test_one:\n    api: cd backend && gradle test --tests {test}\n    web: cd frontend && vitest run {file}\n')


    const actual = [cycleTestCommands(root, { test: 't', file: 'a.test.ts' }, true), missingTestOne(root, 'a.test.ts')]


    assert.deepEqual(actual, [['cd frontend && vitest run src/a.test.ts'], null])
  })
})

describe('slice status', () => {
  it('counts a finished slice as its last cycle, never past the number of cycles', () => {
    const state = { slice: '001-x', stage: 'done', cycle: 2, cycles: [{ id: 'T001' }, { id: 'T002' }], acs: ['AC-1'], acsDone: ['AC-1'], reviewRounds: {}, driftRestarts: 0 }


    const actual = describeSlice(state).split('\n')[1]


    assert.match(actual, /^cycle 2\/2: /)
  })

  it('says to commit the state of a finished slice, so the merged state never looks unfinished', () => {
    const state = { slice: '001-x', stage: 'done', cycle: 1, cycles: [{ id: 'T001' }], acs: ['AC-1'], acsDone: ['AC-1'], reviewRounds: {}, driftRestarts: 0 }


    const actual = describeSlice(state, 'specs/001-x', '.')


    assert.match(actual, /next: commit the slice state \(git add specs\/001-x\/\.slice-state\.json/)
  })

  it('points spec-kit at the slice it starts, and again when the plan is handed back, so plan and tasks land in it', () => {
    const { root, dir } = newSlice()
    mkdirSync(join(root, '.specify'), { recursive: true })
    writeFileSync(join(root, '.specify', 'feature.json'), '{"feature_directory":"specs/009-last"}\n')


    init(dir)


    assert.deepEqual(JSON.parse(readFileSync(join(root, '.specify', 'feature.json'), 'utf8')), { feature_directory: 'specs/002-x' })
  })
})

describe('refusal text', () => {
  it('tells the agent a refusal is its own to fix', () => {
    const actual = refusalText(new SliceError('Stage 4 needs a passing run recorded with `slice run`.'))


    assert.equal(actual, `slice: Stage 4 needs a passing run recorded with \`slice run\`.\nslice: ${SELF_FIX}`)
  })

  it('leaves a block that asks a human as it is', () => {
    const actual = refusalText(new SliceError('Slice is blocked: drift still found after 3 fix rounds; ask a human'))


    assert.equal(actual, 'slice: Slice is blocked: drift still found after 3 fix rounds; ask a human')
  })
})

describe('failingTestExpected: the stop hook asks the engine whether a cycle test is meant to fail', () => {
  const repositoryAt = (stage, { cycle = 0, cycles = 2 } = {}) => {
    const root = mkdtempSync(join(tmpdir(), 'slice-failing-'))
    mkdirSync(join(root, 'specs', '001-slice'), { recursive: true })
    writeFileSync(join(root, 'specs', '001-slice', '.slice-state.json'), JSON.stringify({ stage, cycle, cycles: Array.from({ length: cycles }, (_, id) => ({ id: `T00${id}` })) }))
    return root
  }

  it('expects a failing test while a cycle is at one-test or implement', () => {
    assert.equal(failingTestExpected(repositoryAt(2)), true)
    assert.equal(failingTestExpected(repositoryAt(4)), true)
  })

  it('expects passing tests from review on, once every cycle is finished, and with no slice', () => {
    assert.equal(failingTestExpected(repositoryAt(5)), false)
    assert.equal(failingTestExpected(repositoryAt(2, { cycle: 2, cycles: 2 })), false)
    assert.equal(failingTestExpected(mkdtempSync(join(tmpdir(), 'slice-none-'))), false)
  })
})

describe('run: a check that leaves temporary files behind fails', () => {
  const sliceAtStage2 = () => {
    const { root, dir } = newSlice()
    init(dir)
    passStage(dir, root)
    return { dir }
  }

  const leaving = (names) => (command, options) => {
    for (const name of names) writeFileSync(join(options.env.TMPDIR, name), 'x')
    return { status: 0, stdout: 'ok', stderr: '' }
  }

  it('fails a passing command that leaves files in its own temporary directory, and names them', () => {
    const { dir } = sliceAtStage2()


    const actual = run(dir, 2, 'just quick-check', { exec: leaving(['fixture-1', 'fixture-2']) })


    assert.equal(actual.exit, 1)
    assert.match(actual.output, /left 2 file\(s\) or folder\(s\) in its temporary directory \(fixture-1, fixture-2\)/)
    assert.match(actual.output, /language\.tmp_caches/)
  })

  it('passes a command whose tool keeps its own cache in the temporary directory, once language.tmp_caches names that cache', () => {
    const { dir } = sliceAtStage2()
    writeRules(join(dir, '..', '..'), { language: { ...LANGUAGE, tmp_caches: ['tool-cache-*'] } })


    const actual = run(dir, 2, 'just quick-check', { exec: leaving(['tool-cache-1']) })


    assert.equal(actual.exit, 0)
  })

  it('passes a command that cleans up after itself', () => {
    const { dir } = sliceAtStage2()


    const actual = run(dir, 2, 'just quick-check', { exec: leaving([]) })


    assert.equal(actual.exit, 0)
  })

  it('turns the runtime compile cache off, so a tool that caches its own code in the temporary directory is not a leak', () => {
    const { dir } = sliceAtStage2()
    const seen = []


    run(dir, 2, 'just quick-check', { exec: (command, options) => (seen.push(options.env.NODE_DISABLE_COMPILE_CACHE), { status: 0, stdout: 'ok', stderr: '' }) })


    assert.deepEqual(seen, ['1'])
  })
})

describe('waitingForHuman: the stop hook lets a blocked slice wait for its answer', () => {
  it('is true only while a slice is blocked', () => {
    const root = mkdtempSync(join(tmpdir(), 'slice-waiting-'))
    mkdirSync(join(root, 'specs', '001-slice'), { recursive: true })
    writeFileSync(join(root, 'specs', '001-slice', '.slice-state.json'), JSON.stringify({ stage: 4, blocked: 'ask a human' }))
    assert.equal(waitingForHuman(root), true)
    writeFileSync(join(root, 'specs', '001-slice', '.slice-state.json'), JSON.stringify({ stage: 4, blocked: null }))
    assert.equal(waitingForHuman(root), false)
  })
})

describe('nextStep: status says what the CLI needs next, so nobody reads the engine to find out', () => {
  const repository = () => {
    const root = mkdtempSync(join(tmpdir(), 'slice-next-'))
    mkdirSync(join(root, '.harness'))
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  fast_check: just quick-check\n  accept: just accept\n')
    mkdirSync(join(root, 'specs', '001-a'), { recursive: true })
    writeFileSync(join(root, 'specs', '001-a', 'spec.md'), 'Feature map: F-1\n')
    return root
  }
  const at = (stage, kind = 'red') => ({ stage, cycle: 0, cycles: [{ id: 'T001', ac: 'AC-1', kind, test: 'adds a task', file: 'A.test.ts' }] })

  it('tells a Red cycle to record a runtime failure of its test and a green fast check, with the configured command', () => {
    const root = repository()


    const actual = nextStep(at(2), join(root, 'specs', '001-a'), root).join('\n')


    assert.match(actual, /`adds a task` in A\.test\.ts/)
    assert.match(actual, /fail at runtime/)
    assert.match(actual, /slice run \S+ 2 -- "just quick-check"/)
  })

  it('gives a cycle of several tests one Red command per test', () => {
    const root = repository()
    writeFileSync(join(root, '.harness', 'config.yml'), "commands:\n  test_one: run-one '{test}'\n")
    const state = { stage: 2, cycle: 0, cycles: [{ id: 'T001', ac: 'AC-1', kind: 'red', test: 'a', file: 'A.test.ts', tests: [{ test: 'a', file: 'A.test.ts' }, { test: 'b', file: 'B.test.ts' }] }] }


    const actual = nextStep(state, join(root, 'specs', '001-a'), root).join('\n')


    assert.match(actual, /Red: slice run \S+ 2 -- "run-one 'a'"; slice run \S+ 2 -- "run-one 'b'"; each must fail at runtime/)
  })

  it('tells a guard cycle its test must pass on the first run', () => {
    const root = repository()


    const actual = nextStep(at(2, 'guard'), join(root, 'specs', '001-a'), root).join('\n')


    assert.match(actual, /PASS on its first run/)
  })

  it('tells acceptance to run the configured accept command and which journey title must show', () => {
    const root = repository()


    const actual = nextStep(at(9), join(root, 'specs', '001-a'), root).join('\n')


    assert.match(actual, /slice run \S+ 9 -- "just accept"; a passing test titled with F-1/)
  })

  it('tells the review to advance after its PASS, and the drift of a UI slice to record the web scan', () => {
    const root = repository()
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  web_scan: just web-scan\npaths:\n  ui: [frontend]\n')
    writeFileSync(join(root, 'specs', '001-a', 'spec.md'), 'Touches: frontend/src/**\n')


    const actual = [5, 10].map((stage) => nextStep(at(stage), join(root, 'specs', '001-a'), root).join('\n'))


    assert.match(actual[0], /"reviewer: no blocking findings" \(or its findings table\), then slice advance/)
    assert.match(actual[1], /the web scan "just web-scan"/)
  })

  it('never offers another package\'s test command, and names the test_one entry the test needs', () => {
    const root = repository()
    writeFileSync(join(root, '.harness', 'config.yml'), OTHER_PACKAGE)
    const state = { stage: 2, cycle: 0, cycles: [{ id: 'T001', ac: 'AC-1', kind: 'red', test: 'greets', file: 'scripts/greet.test.mjs' }] }


    const actual = nextStep(state, join(root, 'specs', '001-a'), root).join('\n')


    assert.doesNotMatch(actual, /gradlew/)
    assert.match(actual, /commands\.test_one\.scripts is missing/)
  })

  it('says the tests are locked at implementation, and reopened in the fix round after a review NEEDS_FIX', () => {
    const root = repository()
    const first = { stage: 4, cycle: 0, cycles: [{ ...at(4).cycles[0], reviewedTest: 'digest' }] }
    const fixRound = { stage: 4, cycle: 0, cycles: [{ ...at(4).cycles[0], reviewedTest: null }] }


    const actual = [first, fixRound].map((state) => nextStep(state, join(root, 'specs', '001-a'), root).join('\n'))


    assert.match(actual[0], /tests are locked, so never edit them/)
    assert.match(actual[1], /review reopened the cycle's tests for this fix round/)
  })

  it('sends a blocked slice to a human', () => {
    const actual = nextStep({ ...at(4), blocked: 'too many rounds' })


    assert.match(actual.join('\n'), /ask a human, then slice unblock/)
  })
})

describe('a slice whose prerequisite is still running', () => {
  const laterSlice = (root) => {
    const later = join(root, 'specs', '003-y')
    mkdirSync(later, { recursive: true })
    writeFileSync(join(later, 'spec.md'), 'Prerequisites: specs/002-x\n- **AC-1** Given … When … Then …')
    writeFileSync(join(later, 'brief.md'), '# Brief\n\nValue: people filter their list\n\n## Choices\n- none\n\nConsent: "yes"\n')
    return later
  }

  it('plans early, and waits at the first test until the prerequisite slice is done', () => {
    const { root, dir } = newSlice()
    init(dir)
    const later = laterSlice(root)
    init(later)
    verdict(later, 'PASS', '', root)


    const actual = () => advance(later)


    assert.throws(actual, (error) => error instanceof SliceError && /waits for 002-x \(stage 1\)/.test(error.message))
    assert.equal(load(later).stage, 1)
  })

  it('starts its first test from the commit the prerequisite slice left, so that slice\'s work is not its own', () => {
    const { root, dir } = newSlice()
    commitAll(root, 'plan')
    init(dir)
    const later = laterSlice(root)
    init(later)
    const plannedAt = load(later).base
    verdict(later, 'PASS', '', root)
    save(dir, { ...load(dir), stage: 'done' })
    commitAll(root, 'the prerequisite slice')


    const actual = advance(later)


    assert.equal(actual.stage, 2)
    assert.notEqual(actual.base, plannedAt)
    assert.equal(actual.base, spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim())
  })

  it('does not wait for a prerequisite that is not a slice of this repository', () => {
    const { root, dir } = newSlice({ prerequisites: 'Prerequisites: specs/000-gone' })
    init(dir)
    verdict(dir, 'PASS', '', root)


    const actual = advance(dir)


    assert.equal(actual.stage, 2)
  })
})

describe('a slice built on its own branch next to others', () => {
  const sh = (root, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8' })
  const atDrift = () => {
    const { root, dir } = newSlice()
    commitAll(root, 'plan')
    sh(root, 'checkout', '-q', '-b', 'feat/board')
    sh(root, 'checkout', '-q', '-b', 'feat/board--002-x')
    init(dir)
    save(dir, { ...load(dir), stage: 10, cycle: 2, cycles: [], acsDone: ['AC-1', 'AC-2'] })
    return { root, dir }
  }
  const otherSliceLands = (root) => {
    sh(root, 'checkout', '-q', 'feat/board')
    writeFileSync(join(root, 'other.md'), 'another slice')
    sh(root, 'add', 'other.md')
    sh(root, 'commit', '-qm', 'another slice')
    sh(root, 'checkout', '-q', 'feat/board--002-x')
  }

  it('is not done until it holds what the feature branch gained meanwhile', () => {
    const { root, dir } = atDrift()
    otherSliceLands(root)


    const actual = () => verdict(dir, 'PASS', 'reviewer: no blocking findings', root)


    assert.throws(actual, (error) => error instanceof SliceError && /feat\/board moved on .* git merge feat\/board here/.test(error.message))
  })

  it('runs acceptance again on the merged code, so it still does its job next to the others', () => {
    const { root, dir } = atDrift()
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  accept: just accept\n')
    run(dir, 10, 'just accept', { cwd: root, exec: fakeExec(0, 'ok') })
    otherSliceLands(root)
    sh(root, 'merge', '-q', '--no-edit', 'feat/board')


    const actual = () => verdict(dir, 'PASS', 'reviewer: no blocking findings', root)


    assert.throws(actual, (error) => error instanceof SliceError && /Acceptance ran before feat\/board was merged in/.test(error.message))
  })

  const conflictingMerge = (root) => {
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'src', 'app.js'), 'ours')
    sh(root, 'add', 'src/app.js')
    sh(root, 'commit', '-qm', 'this slice')
    sh(root, 'checkout', '-q', 'feat/board')
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'src', 'app.js'), 'theirs')
    writeFileSync(join(root, 'src', 'other.js'), 'theirs alone')
    sh(root, 'add', 'src')
    sh(root, 'commit', '-qm', 'another slice')
    sh(root, 'checkout', '-q', 'feat/board--002-x')
    sh(root, 'merge', '-q', '--no-edit', 'feat/board')
    writeFileSync(join(root, 'src', 'app.js'), 'ours and theirs')
    sh(root, 'add', 'src/app.js')
  }

  it('lets the merge of the feature branch be committed past the stages that write code, conflicts settled, because the checks run on the merged code next', () => {
    const { root, dir } = atDrift()
    conflictingMerge(root)


    const actual = guard(root, { staged: stagedFiles(root), ...branchState(root) })


    assert.deepEqual(actual, [], `${dir}: ${actual.join('\n')}`)
  })

  it('still refuses code the merge did not bring, so a merge commit carries no new work', () => {
    const { root } = atDrift()
    conflictingMerge(root)
    writeFileSync(join(root, 'src', 'extra.js'), 'new work')
    sh(root, 'add', 'src/extra.js')


    const actual = guard(root, { staged: stagedFiles(root), ...branchState(root) })


    assert.match(actual.join('\n'), /^src\/extra\.js: product code is committed only at a slice stage that writes code/)
  })

  const turnOf = (root) => join(root, '.git', 'harness-acceptance-turn')
  const atAcceptance = () => {
    const { root, dir } = atDrift()
    writeFileSync(join(root, '.harness', 'config.yml'), 'commands:\n  accept: just accept\n')
    return { root, dir }
  }

  it('holds the acceptance turn of the whole repository while acceptance runs, so two worktrees never start the app on the same ports at once', () => {
    const { root, dir } = atAcceptance()
    const seen = []
    const exec = () => {
      seen.push(readFileSync(join(turnOf(root), 'pid'), 'utf8'))
      return { status: 0, stdout: 'ok', stderr: '' }
    }


    run(dir, 10, 'just accept', { cwd: root, exec })


    assert.deepEqual([seen, existsSync(turnOf(root))], [[String(process.pid)], false])
  })

  it('takes the turn over from a run that died, so a crash never blocks acceptance for good', () => {
    const { root, dir } = atAcceptance()
    mkdirSync(turnOf(root))
    writeFileSync(join(turnOf(root), 'pid'), '999999999')


    const actual = run(dir, 10, 'just accept', { cwd: root, exec: fakeExec(0, 'ok') })


    assert.equal(actual.exit, 0)
  })

  it('says who holds the turn when the wait runs out, so the agent waits for that slice instead of changing code', () => {
    const { root, dir } = atAcceptance()
    mkdirSync(turnOf(root))
    writeFileSync(join(turnOf(root), 'pid'), String(process.pid))


    const actual = () => run(dir, 10, 'just accept', { cwd: root, exec: fakeExec(0, 'ok'), turnWaitMs: 0 })


    assert.throws(actual, (error) => error instanceof SliceError && /Another slice of this repository is running acceptance \(process \d+\).*run it again when that one ends/.test(error.message))
  })

  it('takes no turn for other commands, so tests of different slices run at the same time', () => {
    const { root, dir } = atAcceptance()
    mkdirSync(turnOf(root))
    writeFileSync(join(turnOf(root), 'pid'), String(process.pid))


    const actual = run(dir, 10, 'just test', { cwd: root, exec: fakeExec(0, 'ok'), turnWaitMs: 0 })


    assert.equal(actual.exit, 0)
  })

  it('passes drift on the feature branch itself, where nothing is merged in', () => {
    const { root, dir } = atDrift()
    otherSliceLands(root)
    sh(root, 'checkout', '-q', 'feat/board')


    const actual = verdict(dir, 'PASS', 'reviewer: no blocking findings', root)


    assert.equal(actual.verdicts.at(-1).value, 'PASS')
  })
})
