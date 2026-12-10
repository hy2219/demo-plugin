import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { applyCapabilities, mergeFragments } from './capabilities.mjs'
import { parseYaml } from './config.mjs'

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'capabilities.mjs')

const MANIFEST = [
  'stack: pack',
  'capabilities:',
  '  always:',
  '    practices: [task-runner]',
  '  store:',
  '    practices: [persistence]',
  '    ask: "Does it keep data?"',
  '    default: "yes"',
  '    env: ["STORE_URL", "STORE_USER"]',
  '    setup_steps:',
  "      - if: hashFiles('compose.yaml') != ''",
  '        run: compose pull',
  '    config:',
  '      human_gates:',
  "      - '**/migration/**'",
  '      - compose.yaml',
  '      parallel:',
  '        shared:',
  '        - compose.yaml',
  '    code_rules:',
  '      pyramid:',
  '        integration_markers:',
  '        - StoreTest',
  '  screens:',
  '    practices: [app-shell]',
  '    env: ["*_BASE_URL"]',
  '    setup_steps:',
  "      - if: hashFiles('frontend/package.json') != ''",
  '        run: cd frontend && tool install',
  '    config:',
  '      product:',
  '        baseline: Widely available',
  '        roots:',
  '          frontend: frontend',
  '      commands:',
  '        test_one:',
  '          frontend: cd frontend && tool test {file}',
  '      paths:',
  '        ui:',
  '        - frontend',
  '      human_gates:',
  '      - compose.yaml',
  '    code_rules:',
  '      implementation:',
  '      - frontend/src/**',
  '  clash:',
  '    config:',
  '      commands:',
  '        test_one:',
  '          frontend: other test {file}',
  '',
].join('\n')

const PACK = {
  env: [],
  setup_steps: [{ if: "hashFiles('build.file') != ''", run: 'cd backend && build warm' }],
  config: { product: { roots: { backend: 'backend' } }, human_gates: ['**/build.file'] },
  code_rules: { implementation: ['backend/src/**'], pyramid: { integration_markers: ['AppTest'] } },
}

const CONFIG = [
  'version: 1',
  '# chosen ids',
  'capabilities: []',
  'product:',
  '  id: shop # the product id',
  '  roots: {} # package root directories',
  'commands:',
  '  test: just test',
  '  test_one: {} # one test per package',
  'paths:',
  '  specs: specs',
  'human_gates:',
  '  - ".harness/**"',
  'parallel:',
  '  max: 3',
  '  shared:',
  '    - justfile',
  '',
].join('\n')

const SETUP = [
  'jobs:',
  '  setup:',
  '    steps:',
  '      - uses: actions/checkout@abc',
  '      # each capability adds its setup_steps:',
  '',
].join('\n')

const repository = ({ config = CONFIG, manifest = MANIFEST } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'capabilities-'))
  for (const folder of ['.harness/reference/pack', '.github/workflows', '.github/instructions']) mkdirSync(join(root, folder), { recursive: true })
  writeFileSync(join(root, '.harness/reference/harness.manifest.yml'), manifest)
  writeFileSync(join(root, '.harness/reference/pack/pack.json'), JSON.stringify(PACK))
  writeFileSync(join(root, '.harness/config.yml'), config)
  writeFileSync(join(root, '.harness/code-rules.json'), `${JSON.stringify({ implementation: [], pyramid: { integration_markers: [] }, capability_markers: {} }, null, 2)}\n`)
  writeFileSync(join(root, '.github/workflows/copilot-setup-steps.yml'), SETUP)
  writeFileSync(join(root, '.github/instructions/screens.instructions.md'), 'Pages live in `frontend/src/pages`.\n')
  writeFileSync(join(root, '.env.template'), '# keys only\n')
  return root
}
const read = (root, file) => readFileSync(join(root, file), 'utf8')

describe('mergeFragments', () => {
  it('joins lists without duplicates and merges maps key by key, in fragment order', () => {
    const fragments = [
      { owner: 'the stack pack', value: { paths: { ui: ['frontend'] }, human_gates: ['a'] } },
      { owner: 'capability design', value: { paths: { ui: ['ui'], catalog: 'ui/src' }, human_gates: ['a', 'b'] } },
    ]


    const actual = mergeFragments({ human_gates: ['x'] }, fragments, { file: 'config.yml' })


    assert.deepEqual(actual, { merged: { human_gates: ['x', 'a', 'b'], paths: { ui: ['frontend', 'ui'], catalog: 'ui/src' } }, problems: [] })
  })

  it('refuses two fragments that give one scalar different values, naming both', () => {
    const fragments = [
      { owner: 'capability screens', value: { commands: { test_one: { frontend: 'one' } } } },
      { owner: 'capability clash', value: { commands: { test_one: { frontend: 'two' } } } },
    ]


    const actual = mergeFragments({}, fragments, { file: 'config.yml' }).problems


    assert.equal(actual.length, 1)
    assert.match(actual[0], /commands\.test_one\.frontend: capability screens sets "one", capability clash sets "two"/)
  })

  it('keeps a value the document already holds where the caller says it wins', () => {
    const fragments = [{ owner: 'capability screens', value: { product: { roots: { frontend: 'frontend' } } } }]


    const actual = mergeFragments({ product: { roots: { frontend: 'web' } } }, fragments, { file: 'config.yml', keeps: (path) => path.startsWith('.product.') })


    assert.deepEqual(actual, { merged: { product: { roots: { frontend: 'web' } } }, problems: [] })
  })
})

describe('applyCapabilities', () => {
  it('writes the chosen ids and merges the stack pack before each capability into the configuration, keeping its comments', () => {
    const root = repository()


    applyCapabilities(root, ['screens', 'store'])


    const text = read(root, '.harness/config.yml')
    const config = parseYaml(text)
    assert.deepEqual(config.capabilities, ['store', 'screens'])
    assert.deepEqual(config.human_gates, ['.harness/**', '**/build.file', '**/migration/**', 'compose.yaml'])
    assert.deepEqual(config.parallel.shared, ['justfile', 'compose.yaml'])
    assert.deepEqual(config.product.roots, { backend: 'backend', frontend: 'frontend' })
    assert.equal(config.commands.test_one.frontend, 'cd frontend && tool test {file}')
    assert.ok(text.includes('# chosen ids') && text.includes('  id: shop # the product id') && text.includes('  roots: # package root directories'))
  })

  it('has nothing to merge for a repository that follows its own code, and refuses a capability since only a reference brings one', () => {
    const root = repository({ config: `reference:\n  repo: self\n${CONFIG}` })
    rmSync(join(root, '.harness/reference'), { recursive: true })
    const before = read(root, '.harness/config.yml')


    const actual = [applyCapabilities(root, []), applyCapabilities(root, ['screens'])]


    assert.deepEqual([actual[0].problems, actual[0].chosen, read(root, '.harness/config.yml')], [[], [], before])
    assert.match(actual[1].problems[0], /unknown capability screens \(the manifest has: always, backend\)/)
  })

  it('stores every capability fragment as capability_markers and merges the chosen code rules', () => {
    const root = repository()


    applyCapabilities(root, ['store'])


    const rules = JSON.parse(read(root, '.harness/code-rules.json'))
    assert.deepEqual(Object.keys(rules.capability_markers), ['always', 'store', 'screens', 'clash'])
    assert.equal(rules.capability_markers.store.ask, undefined)
    assert.deepEqual(rules.implementation, ['backend/src/**'])
    assert.deepEqual(rules.pyramid.integration_markers, ['AppTest', 'StoreTest'])
  })

  it('keeps the interview answers for product values and adapts the fragment paths to them', () => {
    const root = repository({ config: CONFIG.replace('  roots: {} # package root directories', '  roots:\n    frontend: web') })


    applyCapabilities(root, ['screens'])


    const config = parseYaml(read(root, '.harness/config.yml'))
    assert.equal(config.product.roots.frontend, 'web')
    assert.deepEqual(config.paths.ui, ['web'])
    assert.equal(config.commands.test_one.frontend, 'cd web && tool test {file}')
    assert.deepEqual(JSON.parse(read(root, '.harness/code-rules.json')).implementation, ['backend/src/**', 'web/src/**'])
    assert.equal(read(root, '.github/instructions/screens.instructions.md'), 'Pages live in `web/src/pages`.\n')
  })

  it('appends env keys once, keys only, and leaves keys with * to name per system', () => {
    const root = repository()


    const actual = applyCapabilities(root, ['store', 'screens'])


    assert.equal(read(root, '.env.template'), '# keys only\nSTORE_URL=\nSTORE_USER=\n')
    assert.match(actual.notes.join('\n'), /\*_BASE_URL once per named system/)
  })

  it('adds setup steps once each, the stack pack first, each with the condition on a file it needs', () => {
    const root = repository()


    applyCapabilities(root, ['store', 'screens'])


    const steps = parseYaml(read(root, '.github/workflows/copilot-setup-steps.yml')).jobs.setup.steps
    assert.deepEqual(steps.slice(1), [
      { if: "hashFiles('build.file') != ''", run: 'cd backend && build warm' },
      { if: "hashFiles('compose.yaml') != ''", run: 'compose pull' },
      { if: "hashFiles('frontend/package.json') != ''", run: 'cd frontend && tool install' },
    ])
  })

  it('refuses a setup step without its own condition, so a step never runs where its files are missing', () => {
    const root = repository({ manifest: MANIFEST.replace("      - if: hashFiles('compose.yaml') != ''\n        run: compose pull", '      - compose pull') })


    const actual = applyCapabilities(root, ['store'])


    assert.match(actual.problems.join('\n'), /store: setup step "compose pull" has no if:/)
  })

  it('changes nothing when it runs again, and adds a later capability to those already chosen', () => {
    const root = repository()
    applyCapabilities(root, ['store'])
    const files = ['.harness/config.yml', '.harness/code-rules.json', '.github/workflows/copilot-setup-steps.yml', '.env.template']
    const before = files.map((file) => read(root, file))


    const again = applyCapabilities(root, ['store'])
    const after = files.map((file) => read(root, file))
    applyCapabilities(root, ['screens'])


    assert.deepEqual(again.files, [])
    assert.deepEqual(after, before)
    assert.deepEqual(parseYaml(read(root, '.harness/config.yml')).capabilities, ['store', 'screens'])
    assert.deepEqual(applyCapabilities(root, []).files, [])
  })

  it('refuses a scalar two capabilities set differently and writes nothing', () => {
    const root = repository()


    const actual = applyCapabilities(root, ['screens', 'clash'])


    assert.match(actual.problems.join('\n'), /commands\.test_one\.frontend: capability screens sets .*, capability clash sets "other test \{file\}"/)
    assert.equal(read(root, '.harness/config.yml'), CONFIG)
  })

  it('refuses an id the manifest does not have, from the command line, and writes nothing', () => {
    const root = repository()


    const actual = spawnSync(process.execPath, [CLI, 'apply', 'store', 'queue'], { cwd: root, encoding: 'utf8' })


    assert.equal(actual.status, 1)
    assert.match(actual.stderr, /unknown capability queue/)
    assert.equal(read(root, '.harness/config.yml'), CONFIG)
  })
})
