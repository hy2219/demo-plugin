import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { baseline, capabilityMarkers, checkCapabilities, checkComments, checkReferenceLikeness, checkDomainFreePaths, glossaryCodeNames, checkRoots, checkLegacy, checkPyramid, checkTableTests, checkTestSupport, checkUnused, commentsIn, fragmentConflicts, globToRegExp, parseManifestCapabilities, yamlEntries, checkLanguage, run } from './code-rules.mjs'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const rules = {
  implementation: ['src/main/**/*.kt', 'web/src/**/*.{ts,tsx}', '!**/*.test.{ts,tsx}'],
  unit_test_pairs: [
    { source: '^src/main/(.+)\\.kt$', tests: ['src/test/$1Test.kt'] },
    { source: '^web/src/(.+)\\.(tsx?)$', tests: ['web/src/$1.test.$2', 'web/src/$1.test.tsx'] },
  ],
  unit_test_exempt: { 'web/src/main.tsx': 'entry point, run by the e2e tests' },
  no_comments: { allow: ['^/// <reference ', '^// biome-ignore \\S+: \\S.*'] },
  language: {
    comment_syntax: { '.kt': 'slash', '.ts': 'slash-regex', '.tsx': 'slash-regex', '.mjs': 'slash-regex', '.py': 'hash' },
    product_source: ['**/*.kt', '**/*.{ts,tsx}'],
    packages: [{ files: '**/*.kt', declaration: '^package\\s+([\\w.]+)', import: '^import\\s+([\\w.]+)' }],
    relative_imports: [{ pattern: '(?:from\\s+|import\\s*\\(\\s*|import\\s+)[\'"](\\.{1,2}/[^\'"]+)[\'"]', suffixes: ['', '.ts', '.tsx', '/index.ts'] }],
    modules: { settings: 'settings.gradle.kts', build: 'build.gradle.kts', dependency: '^\\s*(\\w+)\\(project\\(["\']:([\\w:-]+)["\']\\)\\)', test_configuration: '^test', separator: ':' },
  },
  pyramid: {
    tests: ['src/test/**/*Test.kt', 'web/src/**/*.test.{ts,tsx}', 'e2e/**/*.spec.ts'],
    test_case: { '**/*.kt': '^\\s*@Test\\b', '**/*.{ts,tsx}': '^\\s*(it|test)\\(' },
    e2e: ['e2e/**'],
    integration_markers: ['@SpringBootTest'],
  },
}

const readFrom = (contents) => (path) => contents[path] ?? ''

describe('globToRegExp', () => {
  it('matches any depth with ** and one segment with *', () => {
    const actual = globToRegExp('web/src/**/*.{ts,tsx}')


    assert.ok(actual.test('web/src/a/b/c.tsx'))
    assert.ok(actual.test('web/src/c.ts'))
    assert.ok(!actual.test('web/src/c.css'))
  })
})

describe('commentsIn', () => {
  it('finds line, block and doc comments in Kotlin and TypeScript', () => {
    const actual = commentsIn('a.kt', '/** doc */\nclass A {\n  // why\n  val b = 1 /* inline */\n}\n', rules)


    assert.deepEqual(
      actual.map((comment) => comment.line),
      [1, 3, 4],
    )
  })

  it('ignores comment markers inside strings, templates and raw strings', () => {
    const actual = commentsIn('a.ts', "const url = 'http://x'\nconst t = `a // b`\nconst k = \"/* no */\"\n", rules)


    assert.deepEqual(actual, [])
  })

  it('ignores comment markers inside JavaScript regular expressions', () => {
    const actual = commentsIn('a.mjs', "const re = /^\\/\\/ x/\nconst q = /'/\nconst after = 1 // real\n", rules)


    assert.deepEqual(
      actual.map((comment) => comment.line),
      [3],
    )
  })

  it('knows no language by itself: without language.comment_syntax only shell scripts are read', () => {
    const actual = [commentsIn('a.kt', '// why\nclass A\n'), commentsIn('a.sh', '# real\n')]


    assert.deepEqual(
      actual.map((found) => found.length),
      [0, 1],
    )
  })

  it('finds hash comments in shell but not inside quotes or parameter expansions', () => {
    const actual = commentsIn('a.sh', '#!/usr/bin/env bash\necho "# not" ${#items[@]}\n# real\nls # trailing\n')


    assert.deepEqual(
      actual.map((comment) => comment.line),
      [1, 3, 4],
    )
  })
})

describe('checkComments', () => {
  it('checks the implementation paths when no_comments.paths is left empty', () => {
    const files = ['src/main/A.kt']


    const actual = checkComments({ ...rules, no_comments: { paths: [], allow: [] } }, files, readFrom({ 'src/main/A.kt': '// explains\nclass A\n' }))


    assert.equal(actual.length, 1)
  })

  it('reports comments in implementation code with a fix hint', () => {
    const files = ['src/main/A.kt']


    const actual = checkComments(rules, files, readFrom({ 'src/main/A.kt': '// explains\nclass A\n' }))


    assert.equal(actual.length, 1)
    assert.match(actual[0], /^src\/main\/A\.kt:1: .*Rename/)
  })

  it('allows a shebang, a type reference and lint suppressions that give a reason', () => {
    const files = ['web/src/a.ts']
    const text = '/// <reference types="vite/client" />\n// biome-ignore lint/x: the API returns HTML here\nexport const a = 1\n'


    const actual = checkComments(rules, files, readFrom({ 'web/src/a.ts': text }))


    assert.deepEqual(actual, [])
  })

  it('allows only a shebang and shell suppressions with a reason by default, so every other marker comes from no_comments.allow', () => {
    const files = ['web/src/a.ts', 'tools/run.sh']
    const read = readFrom({
      'web/src/a.ts': '/// <reference types="x" />\n// biome-ignore lint/x: the API returns HTML here\nexport const a = 1\n',
      'tools/run.sh': '#!/usr/bin/env bash\n# shellcheck disable=SC1091 # generated at run time\n',
    })


    const actual = checkComments({ implementation: ['web/src/**/*.ts', 'tools/*.sh'], language: { comment_syntax: { '.ts': 'slash-regex' } } }, files, read)


    assert.deepEqual(
      actual.map((problem) => problem.split(': ')[0]),
      ['web/src/a.ts:1', 'web/src/a.ts:2'],
    )
  })

  it('rejects the shell suppression form shellcheck cannot parse, so a directive never switches the file off', () => {
    const files = ['tools/run.sh']


    const actual = checkComments({ ...rules, implementation: ['tools/*.sh'] }, files, readFrom({ 'tools/run.sh': '# shellcheck disable=SC1091 -- generated at run time\n' }))


    assert.equal(actual.length, 1)
    assert.match(actual[0], /^tools\/run\.sh:1: /)
  })

  it('names each file extension in scope that has no comment syntax, once, instead of skipping those files silently', () => {
    const files = ['src/main/a.go', 'src/main/b.go', 'src/main/c.rs']


    const actual = checkComments({ implementation: ['src/main/**'] }, files, readFrom({}))


    assert.deepEqual(
      actual.map((problem) => problem.match(/"(\.\w+)" \(([^)]+)\)/).slice(1)),
      [
        ['.go', 'src/main/a.go'],
        ['.rs', 'src/main/c.rs'],
      ],
    )
  })

  it('rejects a lint suppression without a reason', () => {
    const files = ['web/src/a.ts']


    const actual = checkComments(rules, files, readFrom({ 'web/src/a.ts': '// biome-ignore lint/x\nexport const a = 1\n' }))


    assert.equal(actual.length, 1)
  })

  it('leaves test files to the reviewers, because a short comment there is sometimes the clearest option', () => {
    const files = ['web/src/a.test.ts']


    const actual = checkComments(rules, files, readFrom({ 'web/src/a.test.ts': '// edge case the name cannot carry\n' }))


    assert.deepEqual(actual, [])
  })
})

describe('checkPyramid', () => {
  it('passes when unit tests outnumber integration tests and those outnumber e2e tests', () => {
    const files = ['src/test/ATest.kt', 'src/test/ApiTest.kt', 'e2e/a.spec.ts']
    const read = readFrom({
      'src/test/ATest.kt': '@Test\n@Test\n@Test\n',
      'src/test/ApiTest.kt': '@SpringBootTest\nclass ApiTest {\n@Test\n@Test\n}',
      'e2e/a.spec.ts': "test('journey', () => {})\n",
    })


    const actual = checkPyramid(rules, files, read)


    assert.deepEqual(actual.counts, { unit: 3, integration: 2, e2e: 1 })
    assert.deepEqual(actual.problems, [])
  })

  it('fails when integration tests carry the logic that unit tests should cover', () => {
    const files = ['src/test/ATest.kt', 'src/test/ApiTest.kt']
    const read = readFrom({ 'src/test/ATest.kt': '@Test\n', 'src/test/ApiTest.kt': '@SpringBootTest\n@Test\n@Test\n' })


    const actual = checkPyramid(rules, files, read)


    assert.match(actual.problems[0], /unit 1 ≥ integration 2/)
  })
})

describe('checkPyramid in a new repository', () => {
  it('passes with no tests yet, because a fresh repository has nothing to check', () => {
    const actual = checkPyramid(rules, [], readFrom({}))


    assert.deepEqual(actual.problems, [])
  })

  it('passes with unit tests only, since a level without tests cannot be out of shape', () => {
    const actual = checkPyramid(rules, ['src/test/ATest.kt'], readFrom({ 'src/test/ATest.kt': '@Test\n' }))


    assert.deepEqual(actual.problems, [])
  })

  it('passes with equal counts, as test-first work usually starts with one test per layer', () => {
    const files = ['src/test/ATest.kt', 'src/test/ApiTest.kt', 'e2e/a.spec.ts']
    const read = readFrom({
      'src/test/ATest.kt': '@Test\n',
      'src/test/ApiTest.kt': '@SpringBootTest\n@Test\n',
      'e2e/a.spec.ts': "test('journey', () => {})\n",
    })


    const actual = checkPyramid(rules, files, read)


    assert.deepEqual(actual.problems, [])
  })

  it('fails when e2e tests exist without the integration tests below them', () => {
    const files = ['src/test/ATest.kt', 'e2e/a.spec.ts']
    const read = readFrom({ 'src/test/ATest.kt': '@Test\n@Test\n', 'e2e/a.spec.ts': "test('journey', () => {})\n" })


    const actual = checkPyramid(rules, files, read)


    assert.match(actual.problems[0], /e2e for user journeys/)
  })
})

describe('legacy', () => {
  const legacyRules = { ...rules, legacy: ['src/main/Old.kt'] }

  it('lets an adopting repository keep known violations in listed legacy files only', () => {
    const files = ['src/main/Old.kt', 'src/main/New.kt']
    const read = readFrom({ 'src/main/Old.kt': '// old\n', 'src/main/New.kt': '// new\n' })


    const actual = checkComments(legacyRules, files, read)


    assert.ok(actual.every((problem) => problem.startsWith('src/main/New.kt')))
    assert.equal(actual.length, 1)
  })

  it('fails on a legacy entry for a file that is gone, so the list only shrinks', () => {
    const actual = checkLegacy(legacyRules, [])


    assert.match(actual[0], /no longer exists/)
  })

  it('lists every currently violating file as the starting legacy list', () => {
    const files = ['src/main/Old.kt', 'src/main/Clean.kt', 'src/test/CleanTest.kt']
    const read = readFrom({ 'src/main/Old.kt': '// old\n', 'src/main/Clean.kt': 'class Clean\n' })


    const actual = baseline(rules, files, read)


    assert.deepEqual(actual, ['src/main/Old.kt'])
  })
})

describe('checkDomainFreePaths', () => {
  const glossary = [
    '| Term | Meaning | Code |',
    '|---|---|---|',
    '| Work item | one piece of work | `WorkItem`, `work-items` |',
    '| Lead time | days from start to done | `leadTime` |',
    '| Owner | person on it | undecided |',
  ].join('\n')
  const designSystem = { ...rules, domain_free: ['ui/src/**'] }

  it('takes the glossary code names in backticks, in any spelling', () => {
    const actual = glossaryCodeNames(glossary)


    assert.deepEqual(actual, [['work', 'item'], ['work', 'items'], ['lead', 'time']])
  })

  it('reports a glossary code name inside an identifier of a domain-free path, whatever its case or separators', () => {
    const files = ['ui/src/components/Shell.tsx', 'frontend/src/pages/HomePage.tsx']
    const read = readFrom({
      'ui/src/components/Shell.tsx': 'export function Shell({ title, children }: ShellProps) {\n  const workItems = props.work_items\n}\n',
      'frontend/src/pages/HomePage.tsx': 'const leadTime = useLeadTime()\n',
    })


    const actual = checkDomainFreePaths(designSystem, files, read, glossary)


    assert.deepEqual(actual, [
      'ui/src/components/Shell.tsx:2: "workItems" is the domain word `workitem` from the glossary. ui/src/** is shared by every feature and names nothing of the domain: take the content through generic props or children.',
    ])
  })

  it('matches a glossary name by whole identifier parts, so a longer word that only contains it is not the domain', () => {
    const files = ['ui/src/components/Board.tsx']
    const read = readFrom({ 'ui/src/components/Board.tsx': 'const [state, dispatch] = useReducer(reduce, initial)\nconst border = platformBorder\nconst rows = props.workItemsList\n' })


    const actual = checkDomainFreePaths(designSystem, files, read, '| User | a person | `user` |\n| Order | a purchase | `order` |\n| Form | a page | `form` |\n| Work item | x | `WorkItem` |')


    assert.deepEqual(actual, [
      'ui/src/components/Board.tsx:3: "workItemsList" is the domain word `workitem` from the glossary. ui/src/** is shared by every feature and names nothing of the domain: take the content through generic props or children.',
    ])
  })

  it('is off without domain-free paths or without a glossary', () => {
    const files = ['ui/src/components/Shell.tsx']
    const read = readFrom({ 'ui/src/components/Shell.tsx': 'const leadTime = 1\n' })


    const actual = [...checkDomainFreePaths(rules, files, read, glossary), ...checkDomainFreePaths(designSystem, files, read, '')]


    assert.deepEqual(actual, [])
  })
})

describe('checkReferenceLikeness', () => {
  const body = Array.from({ length: 12 }, (_, index) => `line ${index} of the example`).join('\n')
  const reference = new Map([['backend/src/Example.kt', `package dev.reference\n${body}`]])

  it('names a file that is nearly the same as a reference file, so its author records why it is needed', () => {
    const files = ['app/src/Example.kt']
    const read = readFrom({ 'app/src/Example.kt': `package dev.here\n${body}` })


    const actual = checkReferenceLikeness(rules, files, read, reference)


    assert.deepEqual(actual, ['app/src/Example.kt is nearly the same as the reference backend/src/Example.kt (100%)'])
  })

  it('compares only product source, as language.product_source names it', () => {
    const files = ['app/src/Example.kt']
    const read = readFrom({ 'app/src/Example.kt': `package dev.here\n${body}` })


    const actual = checkReferenceLikeness({ ...rules, language: {} }, files, read, reference)


    assert.deepEqual(actual, [])
  })

  it('says nothing about a file written differently, a short file, or when no reference is present', () => {
    const files = ['app/src/Example.kt', 'app/src/Short.kt']
    const read = readFrom({ 'app/src/Example.kt': 'a different file\nwith other lines', 'app/src/Short.kt': 'x' })


    const actual = [...checkReferenceLikeness(rules, files, read, reference), ...checkReferenceLikeness(rules, files, read, new Map())]


    assert.deepEqual(actual, [])
  })
})

describe('checkTestSupport', () => {
  const withSupport = { ...rules, test_support: ['src/main/support/**', 'web/src/test-support/**', 'components/helpers/**'] }

  it('rejects production code that imports test support, so test helpers never ship', () => {
    const files = ['src/main/support/Fixture.kt', 'src/main/app/Service.kt', 'web/src/test-support/server.ts', 'web/src/api.ts', 'web/src/api.test.ts']
    const read = readFrom({
      'src/main/support/Fixture.kt': 'package dev.example.support\n\nclass Fixture',
      'src/main/app/Service.kt': 'package dev.example.app\n\nimport dev.example.support.Fixture\n',
      'web/src/api.ts': "import { server } from './test-support/server'\n",
      'web/src/api.test.ts': "import { server } from './test-support/server'\n",
    })


    const actual = checkTestSupport(withSupport, files, read)


    assert.deepEqual(actual, [
      'src/main/app/Service.kt: imports test support (dev.example.support.Fixture). Production code never depends on test helpers.',
      'web/src/api.ts: imports test support (./test-support/server). Production code never depends on test helpers.',
    ])
  })

  it('checks no imports and no modules when the language data does not say how they look', () => {
    const files = ['src/main/support/Fixture.kt', 'src/main/app/Service.kt', 'settings.gradle.kts', 'components/app/build.gradle.kts']
    const read = readFrom({
      'src/main/support/Fixture.kt': 'package dev.example.support\n\nclass Fixture',
      'src/main/app/Service.kt': 'package dev.example.app\n\nimport dev.example.support.Fixture\n',
      'components/app/build.gradle.kts': 'dependencies {\n    testImplementation(project(":components:fakes"))\n}\n',
    })


    const actual = checkTestSupport({ ...withSupport, language: {} }, files, read)


    assert.deepEqual(actual, [])
  })

  it('rejects a module that only tests depend on until test_support lists it, so new helpers are classified when they appear', () => {
    const files = ['settings.gradle.kts', 'components/app/build.gradle.kts', 'components/fakes/build.gradle.kts', 'components/helpers/build.gradle.kts', 'components/core/build.gradle.kts']
    const read = readFrom({
      'components/app/build.gradle.kts': [
        'dependencies {',
        '    implementation(project(":components:core"))',
        '    testImplementation(project(":components:core"))',
        '    testImplementation(project(":components:helpers"))',
        '    testImplementation(project(":components:fakes"))',
        '}',
      ].join('\n'),
    })


    const actual = checkTestSupport(withSupport, files, read)


    assert.deepEqual(actual, [
      'components/fakes: only tests depend on this module. Add "components/fakes/**" to test_support in .harness/code-rules.json.',
    ])
  })
})

describe('checkTableTests', () => {
  const withTables = {
    ...rules,
    language: {
      ...rules.language,
      table_tests: [
        {
          files: 'web/src/**/*.test.{ts,tsx}',
          table: ['\\b(?:it|test)\\.each(?=\\s*\\()', '\\bfor\\s*(?=\\()', '\\.forEach(?=\\s*\\()'],
          branch: ['\\bif\\s*\\(', '\\s\\?\\s'],
        },
        {
          files: 'src/test/**/*.kt',
          table: ['@ParameterizedTest[\\s\\S]*?\\bfun\\s+(?:`[^`]*`|\\w+)\\s*(?=\\()'],
          branch: ['\\bif\\s*\\(', '\\bwhen\\b'],
        },
      ],
    },
  }

  it('rejects an if or a ternary inside a table test, so every row is asserted the same way', () => {
    const files = ['web/src/status.test.ts']
    const read = readFrom({
      'web/src/status.test.ts': [
        "it.each([{ status: 401, alert: true }, { status: 500, alert: false }])('maps $status', (row) => {",
        '  const actual = map(row.status)',
        '  if (row.alert) expect(actual.alert).toBe(true)',
        "  expect(actual.kind).toBe(row.status === 401 ? 'signed-out' : 'failed')",
        '})',
      ].join('\n'),
    })


    const actual = checkTableTests(withTables, files, read)


    assert.deepEqual(actual, [
      'web/src/status.test.ts:3: branch (if () inside a table test or a loop over test cases. Put the expected values in each row and assert every row the same way.',
      'web/src/status.test.ts:4: branch (?) inside a table test or a loop over test cases. Put the expected values in each row and assert every row the same way.',
    ])
  })

  it('rejects a branch inside a loop over rows and inside a parameterized test body', () => {
    const files = ['web/src/rows.test.ts', 'src/test/StatusTest.kt']
    const read = readFrom({
      'web/src/rows.test.ts': ['for (const row of rows) {', '  if (row.ok) expect(run(row)).toBe(true)', '}'].join('\n'),
      'src/test/StatusTest.kt': [
        '@ParameterizedTest',
        '@MethodSource("rows")',
        'fun `should map each status`(row: Row) {',
        '    when (row.kind) { else -> assertThat(map(row)).isEqualTo(row.expected) }',
        '}',
      ].join('\n'),
    })


    const actual = checkTableTests(withTables, files, read).map((problem) => problem.split(' inside')[0])


    assert.deepEqual(actual, ['web/src/rows.test.ts:2: branch (if ()', 'src/test/StatusTest.kt:4: branch (when)'])
  })

  it('accepts rows that carry their expected values, branches outside a table, and branch words inside strings or comments', () => {
    const files = ['web/src/clean.test.ts']
    const read = readFrom({
      'web/src/clean.test.ts': [
        'const respond = (status: number) => (status === 0 ? network() : reply(status))',
        "it.each([{ status: 401, expected: 'signed-out' }])('maps $status, if any ? yes : no', (row) => {",
        '  // if (row.alert) is not code',
        '  expect(map(row.status).kind).toBe(row.expected)',
        '})',
        "for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled()",
        'if (process.env.CI) setup()',
      ].join('\n'),
    })


    const actual = checkTableTests(withTables, files, read)


    assert.deepEqual(actual, [])
  })

  it('reads strings and comments with the comment syntax of the language, so a hash-comment language is masked too', () => {
    const python = {
      ...rules,
      language: { ...rules.language, table_tests: [{ files: 'tests/**/*.py', table: ['\\bfor\\s+\\w+\\s+in\\b'], branch: ['\\bif\\b'] }] },
    }
    const read = readFrom({
      'tests/test_status.py': ['for row in ROWS:', '    # if the row is new', '    label = "if pending"', '    if row.alert:', '        assert row.kind'].join('\n'),
    })


    const actual = checkTableTests(python, ['tests/test_status.py'], read)


    assert.deepEqual(
      actual.map((problem) => problem.split(': ')[0]),
      ['tests/test_status.py:4'],
    )
  })

  it('checks nothing when the language data names no table tests, and skips legacy files', () => {
    const files = ['web/src/status.test.ts']
    const read = readFrom({ 'web/src/status.test.ts': 'it.each(rows)("x", (row) => { if (row.a) expect(1).toBe(1) })' })


    const actual = [...checkTableTests(rules, files, read), ...checkTableTests({ ...withTables, legacy: files }, files, read)]


    assert.deepEqual(actual, [])
  })
})

describe('checkCapabilities', () => {
  const markers = {
    database: {
      env: ['DB_URL'],
      setup_steps: ['docker compose pull --quiet'],
      config: { human_gates: ['**/db/migration/**', 'docker-compose.yaml'], parallel: { shared: ['docker-compose.yaml'] } },
      code_rules: { pyramid: { integration_markers: ['PostgresContainerConfig'] } },
    },
    sso: {
      env: ['SSO_CLIENT_ID'],
      setup_steps: ['docker compose pull --quiet'],
      config: { human_gates: ['**/security/**', 'docker-compose.yaml'] },
      code_rules: { unit_test_exempt: { 'backend/**/src/main/kotlin/**/security/SecurityConfig.kt': 'framework wiring' } },
    },
    'infra-cloud': { config: { commands: { infra: 'just infra-check' }, human_gates: ['infra/**'] } },
    ui: { env: ['FRONTEND_URL'], config: { commands: { test_one: { frontend: 'cd frontend && bunx vitest run {file}' } }, paths: { ui: ['frontend'] } } },
  }
  const withMarkers = { ...rules, capability_markers: markers }
  const withDatabaseRules = { ...withMarkers, pyramid: { ...rules.pyramid, integration_markers: ['@SpringBootTest', 'PostgresContainerConfig'] } }
  const config = (lines) => ['version: 1', ...lines].join('\n')
  const uiConfig = ['commands:', '  test_one:', '    frontend: cd frontend && bunx vitest run {file}', 'paths:', '  ui: [frontend]']
  const databaseConfig = ['human_gates:', '  - "**/db/migration/**"', '  - "docker-compose.yaml"', 'parallel:', '  shared:', '    - "docker-compose.yaml"']
  const composeStep = '      - run: docker compose pull --quiet\n'

  it('rejects a capability setup step that runs before the files it needs exist, so the setup workflow does not fail on a new repository', () => {
    const sources = {
      config: config(['capabilities: [database]', ...databaseConfig]),
      env: 'DB_URL=\n',
      setup: `    steps:\n${composeStep}`,
    }


    const actual = checkCapabilities(withDatabaseRules, sources)


    assert.deepEqual(actual, [
      `.github/workflows/copilot-setup-steps.yml: the step "docker compose pull --quiet" of capability database has no if: hashFiles('<a file it needs>') != ''. Guard it as the template's closing comment shows (skill harness-start, step 3).`,
    ])
  })

  it('accepts a capability setup step guarded by a file it needs', () => {
    const sources = {
      config: config(['capabilities: [database]', ...databaseConfig]),
      env: 'DB_URL=\n',
      setup: `    steps:\n      - if: hashFiles('docker-compose.yaml') != ''\n        run: docker compose pull --quiet\n`,
    }


    const actual = checkCapabilities(withDatabaseRules, sources)


    assert.deepEqual(actual, [])
  })

  it('rejects an env key of a capability the repository did not choose, so a template leftover never ships', () => {
    const sources = { config: config(['capabilities: [ui]', ...uiConfig]), env: '# keys only\nDB_URL=\nFRONTEND_URL=/\n' }


    const actual = checkCapabilities(withMarkers, sources)


    assert.deepEqual(actual, [
      '.env.template: "DB_URL" belongs to capability database, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
    ])
  })

  it('rejects human gates, commands and paths of capabilities not chosen, including nested commands', () => {
    const sources = {
      config: config([
        'capabilities:',
        '  - database',
        'commands:',
        '  check: just lint # all checks',
        '  infra: just infra-check # never apply',
        '  test_one:',
        '    frontend: cd frontend && bunx vitest run {file}',
        'paths:',
        '  ui: [frontend] # UI roots',
        'human_gates:',
        '  - "**/db/migration/**" # schema changes',
        '  - "docker-compose.yaml"',
        '  - "infra/**"',
        'parallel:',
        '  shared:',
        '    - "docker-compose.yaml"',
      ]),
      env: 'DB_URL=\n',
      setup: composeStep,
    }


    const actual = checkCapabilities(withDatabaseRules, sources)


    assert.deepEqual(actual, [
      '.harness/config.yml: commands → "infra" belongs to capability infra-cloud, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
      '.harness/config.yml: commands.test_one → "frontend" belongs to capability ui, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
      '.harness/config.yml: paths.ui → "frontend" belongs to capability ui, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
      '.harness/config.yml: human_gates → "infra/**" belongs to capability infra-cloud, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
    ])
  })

  it('keeps an entry that a chosen capability shares with capabilities not chosen', () => {
    const sources = {
      config: config(['capabilities: [sso]', 'human_gates:', '  - "**/security/**"', '  - "docker-compose.yaml"', 'parallel:', '  shared:', '    - "docker-compose.yaml"']),
      env: 'SSO_CLIENT_ID=\n',
      setup: `steps:\n      - if: hashFiles('docker-compose.yaml') != ''\n        run: docker compose pull --quiet\n`,
    }
    const ssoRules = { ...withMarkers, unit_test_exempt: { 'backend/app/src/main/kotlin/dev/x/security/SecurityConfig.kt': 'framework wiring, checked by the app test' } }


    const actual = checkCapabilities(ssoRules, sources)


    assert.deepEqual(actual, [
      '.harness/config.yml: parallel.shared → "docker-compose.yaml" belongs to capability database, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
    ])
  })

  it('names every capability an entry belongs to when none of them is chosen', () => {
    const sources = { config: config(['capabilities: []']), setup: composeStep }


    const actual = checkCapabilities(withMarkers, sources)


    assert.deepEqual(actual, [
      '.github/workflows/copilot-setup-steps.yml: "docker compose pull --quiet" belongs to capability database or sso, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
    ])
  })

  it('reads every line of a multi-line run block, so a leftover step cannot hide in one', () => {
    const sources = {
      config: config(['capabilities: []']),
      setup: ['    steps:', '      - if: hashFiles(\'docker-compose.yaml\') != \'\'', '        run: |', '          echo warming caches', '          docker compose pull --quiet', '      - run: just --version', ''].join('\n'),
    }


    const actual = checkCapabilities(withMarkers, sources)


    assert.deepEqual(actual, [
      '.github/workflows/copilot-setup-steps.yml: "docker compose pull --quiet" belongs to capability database or sso, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
    ])
  })

  it('reads a folded run block as one command', () => {
    const sources = { config: config(['capabilities: []']), setup: ['      - run: >-', '          docker compose', '          pull --quiet', ''].join('\n') }


    const actual = checkCapabilities(withMarkers, sources)


    assert.deepEqual(actual, [
      '.github/workflows/copilot-setup-steps.yml: "docker compose pull --quiet" belongs to capability database or sso, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
    ])
  })

  it('matches code rules entries against marker patterns adapted to the repository layout', () => {
    const repoRules = {
      ...withDatabaseRules,
      unit_test_exempt: { 'backend/app/src/main/kotlin/dev/x/security/SecurityConfig.kt': 'framework wiring, checked by the app test' },
    }


    const actual = checkCapabilities(repoRules, { config: config(['capabilities: [database]', ...databaseConfig]), env: 'DB_URL=\n', setup: composeStep })


    assert.deepEqual(actual, [
      '.harness/code-rules.json: unit_test_exempt → "backend/app/src/main/kotlin/dev/x/security/SecurityConfig.kt" belongs to capability sso, which capabilities in .harness/config.yml does not choose. Remove it, or choose the capability (skill harness-start).',
    ])
  })

  it('rejects a chosen capability whose entry is missing, so a dropped fragment line is caught', () => {
    const sources = { config: config(['capabilities: [ui]', 'commands:', '  test_one:', '    frontend: cd frontend && bunx vitest run {file}']), env: '# keys only\n' }


    const actual = checkCapabilities(withMarkers, sources)


    assert.deepEqual(actual, [
      '.env.template: "FRONTEND_URL" of capability ui is missing. Add it from capability_markers in .harness/code-rules.json, or drop ui from capabilities in .harness/config.yml (skill harness-start).',
      '.harness/config.yml: paths.ui → "frontend" of capability ui is missing. Add it from capability_markers in .harness/code-rules.json, or drop ui from capabilities in .harness/config.yml (skill harness-start).',
    ])
  })

  it('counts an entry adapted to the repository as present for a chosen capability', () => {
    const sources = { config: config(['capabilities: [database]', ...databaseConfig]), env: 'DB_URL=\n', setup: '      - run: |\n          docker compose pull --quiet\n' }


    const actual = checkCapabilities(withDatabaseRules, sources)


    assert.deepEqual(actual, [])
  })

  it('accepts interview answers that replace the fragment defaults for product roots and the design-system package', () => {
    const answered = { ...rules, capability_markers: { 'design-system': { config: { product: { design_system_package: '@harness/ui', roots: { ui: 'ui' } }, paths: { ui: ['ds'] } } } } }
    const sources = { config: config(['capabilities: [design-system]', 'product:', '  design_system_package: "@shop/ds"', '  roots:', '    ui: ds', 'paths:', '  ui: [ds]']) }


    const actual = checkCapabilities(answered, sources)


    assert.deepEqual(actual, [])
  })

  it('rejects a chosen capability that capability_markers does not know, so a typo cannot hide leftovers', () => {
    const actual = checkCapabilities(withMarkers, { config: config(['capabilities: [databse]']) })


    assert.deepEqual(actual, ['.harness/config.yml: capability "databse" is not in capability_markers of .harness/code-rules.json (known: database, sso, infra-cloud, ui).'])
  })

  it('needs the capabilities list once capability_markers exist', () => {
    const actual = checkCapabilities(withMarkers, { config: config([]) })


    assert.deepEqual(actual, ['.harness/config.yml: capabilities is missing. List the chosen capability ids (skill harness-start, §1).'])
  })

  it('checks nothing in a repository without capability_markers', () => {
    const actual = checkCapabilities(rules, { config: config([]), env: 'DB_URL=\n' })


    assert.deepEqual(actual, [])
  })
})

describe('yamlEntries', () => {
  it('skips the lines of a block scalar, so text inside it is never read as keys or items', () => {
    const text = ['notes: | # free text', '  infra: just infra-check', '  - "infra/**"', 'summary: >-', '  commands: none', 'human_gates:', '  - "a" # gate'].join('\n')


    const actual = yamlEntries(text)


    assert.deepEqual(actual, [
      { path: '', value: 'notes' },
      { path: '', value: 'summary' },
      { path: 'human_gates', value: 'a' },
    ])
  })
})

describe('fragmentConflicts', () => {
  it('joins lists and merges maps, so two capabilities may add to the same list', () => {
    const capabilities = {
      ui: { config: { paths: { ui: ['frontend'] }, commands: { test_one: { frontend: 'a' } } } },
      'design-system': { config: { paths: { ui: ['ui'], ui_catalog: 'ui/src/components' }, commands: { test_one: { ui: 'b' } } } },
    }


    const actual = fragmentConflicts(capabilities)


    assert.deepEqual(actual, [])
  })

  it('rejects a scalar that two capabilities set to different values, since it can have one owner only', () => {
    const capabilities = {
      ui: { config: { product: { baseline: 'Widely available' } } },
      e2e: { config: { product: { baseline: 'Newly available' } }, code_rules: { pyramid: { e2e: ['e2e/**'] } } },
      formal: { code_rules: { pyramid: { e2e: 'formal/**' } } },
    }


    const actual = fragmentConflicts(capabilities)


    assert.deepEqual(actual, [
      'capabilities ui and e2e set config.product.baseline to different values ("Widely available", "Newly available"). A scalar has one owner; lists are joined in capability order and maps merged.',
      'capabilities e2e and formal set code_rules.pyramid.e2e to a list and a scalar. A scalar has one owner; lists are joined in capability order and maps merged.',
    ])
  })
})

describe('capabilityMarkers', () => {
  const manifest = [
    'version: 2',
    'practices:',
    '  persistence:',
    '    what: x',
    'capabilities: # interview',
    '  # comment line',
    '  always:',
    '    practices: [task-runner, ci] # every repository',
    '  database:',
    '    practices: [persistence]',
    '    env: ["DB_URL"]',
    '    instructions: [sql-migrations] # rules for this capability',
    '    config: {"human_gates": ["**/db/migration/**"]}',
    '    ask: "Does it store data?"',
    '    default: "yes"',
    '    skeleton: "a repository test against a real database"',
    'later: 1',
  ].join('\n')

  it('reads each capability with its practices and JSON fragments', () => {
    const actual = parseManifestCapabilities(manifest)


    assert.deepEqual(actual, {
      always: { practices: ['task-runner', 'ci'] },
      database: {
        practices: ['persistence'],
        env: ['DB_URL'],
        instructions: ['sql-migrations'],
        config: { human_gates: ['**/db/migration/**'] },
        ask: 'Does it store data?',
        default: 'yes',
        skeleton: 'a repository test against a real database',
      },
    })
  })

  it('keeps every capability without its practices, instructions and interview, so the repository knows the markers with no reference', () => {
    const actual = capabilityMarkers(manifest)


    assert.deepEqual(actual, { always: {}, database: { env: ['DB_URL'], config: { human_gates: ['**/db/migration/**'] } } })
  })

  it('reads block YAML fragments, with nested maps, lists and lists of maps, the same as JSON ones', () => {
    const block = [
      'capabilities:',
      '  database:',
      '    env: [DB_URL]',
      '    setup_steps:',
      "    - if: hashFiles('compose.yaml') != ''",
      '      run: compose pull',
      '    config:',
      '      human_gates:',
      "      - '**/db/migration/**'",
      '      parallel:',
      '        shared:',
      '        - compose.yaml',
      '    code_rules:',
      '      unit_test_pairs:',
      '      - source: ^db/(.+)$',
      '        tests:',
      '        - db/$1.test',
    ].join('\n')


    const actual = capabilityMarkers(block)


    assert.deepEqual(actual, {
      database: {
        env: ['DB_URL'],
        setup_steps: [{ if: "hashFiles('compose.yaml') != ''", run: 'compose pull' }],
        config: { human_gates: ['**/db/migration/**'], parallel: { shared: ['compose.yaml'] } },
        code_rules: { unit_test_pairs: [{ source: '^db/(.+)$', tests: ['db/$1.test'] }] },
      },
    })
  })

})

describe('checkRoots', () => {
  const config = (roots, rest = []) =>
    ['capabilities: [ui, design-system]', 'product:', '  design_system_package: "@harness/ui"', '  roots: # package root directories', ...roots.map((line) => `    ${line}`), ...rest, ''].join('\n')
  const markers = {
    ui: { config: { product: { roots: { frontend: 'frontend' } }, paths: { ui: ['frontend'] } }, code_rules: { unit_test_pairs: [{ source: '^(frontend|ui)/src/(.+)\\.(tsx?)$' }] } },
    'design-system': { config: { product: { design_system_package: '@harness/ui' } }, code_rules: { implementation: ['ui/src/**/*.ts'] } },
    e2e: { setup_steps: ['cd frontend && bunx playwright install'], code_rules: { no_comments: { paths: ['frontend/**/*.ts'] } } },
  }

  it('passes with the default roots, whatever the files name', () => {
    const actual = checkRoots({ implementation: ['frontend/src/**/*.ts'], capability_markers: markers }, { config: config(['frontend: frontend'], ['paths:', '  ui: [frontend]']) })


    assert.deepEqual(actual, [])
  })

  it('passes once every default root is adapted, and ignores product.roots, package names and capabilities not chosen', () => {
    const adapted = {
      ui: { config: { product: { roots: { frontend: 'frontend' } }, paths: { ui: ['web'] } }, code_rules: { unit_test_pairs: [{ source: '^(web|ui)/src/(.+)\\.(tsx?)$' }] } },
      'design-system': markers['design-system'],
      e2e: markers.e2e,
    }


    const actual = checkRoots(
      { implementation: ['web/src/**/*.ts'], unit_test_exempt: { 'web/src/main.tsx': 'entry point' }, capability_markers: adapted },
      { config: config(['frontend: web', 'ui: ui'], ['commands:', '  test_one:', '    frontend: cd web && bunx vitest run {file}', 'paths:', '  ui: [web, ui]']), setup: '      run: cd web && bun install\n' },
    )


    assert.deepEqual(actual, [])
  })

  it('names each default root left in the config, the repository rules, the chosen markers and the setup workflow', () => {
    const actual = checkRoots(
      { implementation: ['web/src/**/*.ts'], unit_test_exempt: { 'frontend/src/main.tsx': 'entry point' }, capability_markers: markers },
      {
        config: config(['frontend: web'], ['commands:', '  test_one:', '    frontend: cd frontend && bunx vitest run {file}', 'paths:', '  ui: [frontend, ui] # UI roots']),
        setup: "      - if: hashFiles('frontend/package.json') != ''\n",
      },
    )


    assert.deepEqual(actual, [
      '.harness/config.yml:8: "frontend: cd frontend && bunx vitest run {file}" still names the default root frontend, but product.roots.frontend is web. Run node .harness/bin/adapt-roots.mjs .harness/config.yml (skill harness-start, §3).',
      '.harness/config.yml:10: "ui: [frontend, ui]" still names the default root frontend, but product.roots.frontend is web. Run node .harness/bin/adapt-roots.mjs .harness/config.yml (skill harness-start, §3).',
      '.harness/code-rules.json: unit_test_exempt → "frontend/src/main.tsx" still names the default root frontend, but product.roots.frontend is web. Run node .harness/bin/adapt-roots.mjs .harness/code-rules.json (skill harness-start, §3).',
      '.harness/code-rules.json: capability_markers.ui.config.paths.ui → "frontend" still names the default root frontend, but product.roots.frontend is web. Run node .harness/bin/adapt-roots.mjs .harness/code-rules.json (skill harness-start, §3).',
      '.harness/code-rules.json: capability_markers.ui.code_rules.unit_test_pairs.source → "^(frontend|ui)/src/(.+)\\.(tsx?)$" still names the default root frontend, but product.roots.frontend is web. Run node .harness/bin/adapt-roots.mjs .harness/code-rules.json (skill harness-start, §3).',
      `.github/workflows/copilot-setup-steps.yml:1: "- if: hashFiles('frontend/package.json') != ''" still names the default root frontend, but product.roots.frontend is web. Run node .harness/bin/adapt-roots.mjs .github/workflows/copilot-setup-steps.yml (skill harness-start, §3).`,
    ])
  })

  it('skips a default root that another package now uses, because swapped roots cannot be told apart', () => {
    const actual = checkRoots({ implementation: ['ui/src/**/*.ts', 'frontend/src/**/*.ts'] }, { config: config(['frontend: ui', 'ui: frontend']) })


    assert.deepEqual(actual, [])
  })
})

describe('checkLanguage', () => {
  it('asks for the stack pack language data once product code exists, because the stage-2 check cannot tell product code without it', () => {
    const actual = checkLanguage({ implementation: ['src/**/*.kt'] }, ['src/App.kt'])


    assert.deepEqual(actual, [
      '.harness/code-rules.json: language.product_source is missing, so the slice CLI cannot tell product code at stage 2. Merge the stack pack\'s code_rules (capabilities.mjs apply); a repository that follows its own code sets it by hand (skill harness-start, Existing code).',
    ])
  })

  it('accepts a repository without product code yet, such as the install commit', () => {
    const actual = checkLanguage({ implementation: ['src/**/*.kt'] }, ['README.md'])


    assert.deepEqual(actual, [])
  })

  it('accepts a repository whose rules name its product source', () => {
    const actual = checkLanguage({ implementation: ['src/**/*.kt'], language: { product_source: ['**/*.kt'] } }, ['src/App.kt'])


    assert.deepEqual(actual, [])
  })
})

describe('code and tests nothing uses', () => {
  const rules = { test_support: ['src/test-support/**'], language: { product_source: ['**/*.kt', '**/*.{ts,tsx}'] } }
  const readOf = (texts) => (path) => texts[path] ?? ''

  it('refuses a switched-off test, so a test that no longer runs is deleted', () => {
    const texts = { 'src/a.test.ts': "it.skip('adds', () => {})\n", 'src/ATest.kt': '@Disabled\n@Test\nfun `adds`() {}\n' }


    const actual = checkUnused(rules, Object.keys(texts), readOf(texts))


    assert.deepEqual(actual.map((problem) => problem.split(': ')[0]), ['src/a.test.ts:1', 'src/ATest.kt:1'])
    assert.match(actual[0], /deleted, never kept/)
  })

  it('refuses a name kept behind an unused suppression', () => {
    const texts = { 'src/ATest.kt': 'class ATest {\n    @Suppress("unused")\n    fun spare() = 1\n}\n', 'src/b.ts': '// biome-ignore lint/correctness/noUnusedVariables: later\nconst spare = 1\n' }


    const actual = checkUnused(rules, Object.keys(texts), readOf(texts))


    assert.deepEqual(actual.map((problem) => problem.split(': ')[0]), ['src/ATest.kt:2', 'src/b.ts:1'])
  })

  it('leaves a suppression of another warning alone', () => {
    const texts = { 'src/A.kt': '@Suppress("UNCHECKED_CAST")\nfun cast() = 1\n' }


    const actual = checkUnused(rules, Object.keys(texts), readOf(texts))


    assert.deepEqual(actual, [])
  })

  it('refuses a test helper no other file names', () => {
    const texts = {
      'src/test-support/OrderFixture.kt': 'class OrderFixture',
      'src/test-support/SpareFixture.kt': 'class SpareFixture',
      'src/OrderTest.kt': 'val order = OrderFixture().build()',
    }


    const actual = checkUnused(rules, Object.keys(texts), readOf(texts))


    assert.deepEqual(actual, ['src/test-support/SpareFixture.kt: Code and tests nothing uses are deleted, never kept: no file names this test helper, so delete it.'])
  })

  it('counts a helper as used when a settings file names it', () => {
    const texts = { 'src/test-support/test-setup.ts': 'export {}', 'vite.config.json': '{ "setupFiles": ["./src/test-support/test-setup.ts"] }' }


    const actual = checkUnused(rules, Object.keys(texts), readOf(texts))


    assert.deepEqual(actual, [])
  })

  it('takes the markers from language.kept_unused when the stack pack names its own', () => {
    const texts = { 'src/A.kt': '@Disabled\nfun a() = 1\n@Pending\nfun b() = 2\n' }


    const actual = checkUnused({ ...rules, language: { ...rules.language, kept_unused: ['@Pending\\b'] } }, Object.keys(texts), readOf(texts))


    assert.deepEqual(actual.map((problem) => problem.split(': ')[0]), ['src/A.kt:3'])
  })
})

describe('run', () => {
  it('refuses a check name it does not know instead of passing with no check run', () => {
    const root = mkdtempSync(join(tmpdir(), 'code-rules-'))
    mkdirSync(join(root, '.harness'))
    writeFileSync(join(root, '.harness', 'code-rules.json'), '{}')


    const actual = run(['comment'], root)


    assert.equal(actual, 2)
  })
})
