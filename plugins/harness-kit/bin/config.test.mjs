import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { configValue, parseYaml, yamlAppend, yamlBlock, yamlEntries, yamlSet } from './config.mjs'

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'config.mjs')
const CONFIG = [
  'version: 1 # schema',
  'plugin: harness-kit@1.2.3',
  'commands:',
  '  fast_check: "just quick-check" # format, lint',
  '  accept: just accept',
  'paths:',
  '  ui: [frontend, "ui/"]',
  'human_gates:',
  '  - "**/Dockerfile"',
  '  - infra/**',
  'notes: |',
  '  free text: with a colon',
  '  - not a list',
  'banner: "build #42 # not a comment" # a comment',
  "why: the team's own words # a comment",
  'limits:',
  '  review_rounds: 3',
  '',
].join('\n')

const repositoryWith = (text) => {
  const root = mkdtempSync(join(tmpdir(), 'config-'))
  mkdirSync(join(root, '.harness'))
  writeFileSync(join(root, '.harness', 'config.yml'), text)
  return root
}

describe('config', () => {
  it('reads scalars without quotes or comments, inline and block lists, and block text', () => {
    const actual = parseYaml(CONFIG)


    assert.equal(actual.commands.fast_check, 'just quick-check')
    assert.deepEqual(actual.paths.ui, ['frontend', 'ui/'])
    assert.deepEqual(actual.human_gates, ['**/Dockerfile', 'infra/**'])
    assert.equal(actual.notes, 'free text: with a colon\n- not a list')
    assert.equal(actual.limits.review_rounds, '3')
    assert.equal(actual.why, "the team's own words")
    assert.equal(actual.banner, 'build #42 # not a comment')
  })

  it('answers a dotted key, and null for one that is missing or a repository with no config', () => {
    const root = repositoryWith(CONFIG)


    assert.equal(configValue(root, 'commands.accept'), 'just accept')
    assert.equal(configValue(root, 'commands.mutation'), null)
    assert.equal(configValue(mkdtempSync(join(tmpdir(), 'none-')), 'commands.accept'), null)
  })

  it('lists each map key under its parent and each list member under its key, never the text of a block', () => {
    const actual = yamlEntries(CONFIG)


    assert.ok(actual.some((entry) => entry.path === 'commands' && entry.value === 'fast_check'))
    assert.ok(actual.some((entry) => entry.path === 'human_gates' && entry.value === 'infra/**'))
    assert.ok(actual.some((entry) => entry.path === '' && entry.value === 'notes'))
    assert.ok(!actual.some((entry) => entry.value === '- not a list'))
  })

  it('prints a value for shell scripts, from the config or a named file, and nothing when it is missing', () => {
    const root = repositoryWith(CONFIG)
    writeFileSync(join(root, 'manifest.yml'), 'stack: pack # the stack pack\n')
    const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8' }).stdout


    assert.equal(run('commands.fast_check'), 'just quick-check\n')
    assert.equal(run('stack', 'manifest.yml'), 'pack\n')
    assert.equal(run('reference.repo'), '')
  })

  it('reads JSON flow maps and lists of maps, and list items whose first key holds block text', () => {
    const text = ['config: {"human_gates": ["a/**"]}', 'steps:', '  - run: |', '      one', '      two', "    if: ok", '  - uses: x@1', 'env: { KEY: "${{ v }}" }', ''].join('\n')


    const actual = parseYaml(text)


    assert.deepEqual(actual.config, { human_gates: ['a/**'] })
    assert.deepEqual(actual.steps, [{ run: 'one\ntwo', if: 'ok' }, { uses: 'x@1' }])
    assert.equal(actual.env, '{ KEY: "${{ v }}" }')
  })

  it('writes block YAML that reads back the same, quoting only what needs it', () => {
    const value = { gates: ['**/x', 'compose.yaml'], steps: [{ if: "hashFiles('f') != ''", run: 'cd a && b' }], scan: 'just scan # advice', id: 'yes', empty: {} }


    const actual = yamlBlock(value)


    assert.deepEqual(parseYaml(actual.join('\n')), value)
    assert.ok(actual.includes("    run: cd a && b") && actual.includes("  - '**/x'") && actual.includes("id: 'yes'"))
  })

  it('inserts a missing nested key at the end of its parent, keeping every other line and comment', () => {
    const actual = yamlSet(CONFIG, ['commands', 'test_one', 'web'], 'cd web && test {file}')


    assert.equal(parseYaml(actual).commands.test_one.web, 'cd web && test {file}')
    assert.ok(actual.includes('  fast_check: "just quick-check" # format, lint\n'))
    assert.equal(actual.replace('  test_one:\n    web: cd web && test {file}\n', ''), CONFIG)
  })

  it('opens an empty inline map to add a key, keeping its comment', () => {
    const actual = yamlSet('product:\n  roots: {} # package roots\nlanguage: en\n', ['product', 'roots', 'web'], 'web')


    assert.equal(actual, 'product:\n  roots: # package roots\n    web: web\nlanguage: en\n')
  })

  it('replaces an empty scalar and inserts a missing top-level key at the end', () => {
    const actual = yamlSet(yamlSet('product:\n  id: "" # the id\n', ['product', 'id'], 'shop'), ['capabilities'], ['a'])


    assert.equal(actual, 'product:\n  id: shop # the id\ncapabilities:\n  - a\n')
  })

  it('appends list members inline to an inline list and as items to a block list', () => {
    const actual = yamlAppend(yamlAppend(CONFIG, ['paths', 'ui'], ['web']), ['human_gates'], ['**/compose.yaml'])


    assert.deepEqual(parseYaml(actual).paths.ui, ['frontend', 'ui/', 'web'])
    assert.ok(actual.includes('  ui: [frontend, ui/, web]\n'))
    assert.ok(actual.includes("  - infra/**\n  - '**/compose.yaml'\nnotes: |"))
  })

  it('runs as a command from a folder with spaces or non-ASCII letters and through a link, so a hook never passes by doing nothing', () => {
    const root = repositoryWith(CONFIG)
    const folder = join(mkdtempSync(join(tmpdir(), 'cli-')), 'a b 한')
    mkdirSync(folder)
    copyFileSync(CLI, join(folder, 'config.mjs'))
    symlinkSync(join(folder, 'config.mjs'), join(folder, 'linked.mjs'))
    const run = (script) => spawnSync(process.execPath, [join(folder, script), 'commands.accept'], { cwd: root, encoding: 'utf8' }).stdout


    const actual = [run('config.mjs'), run('linked.mjs')]


    assert.deepEqual(actual, ['just accept\n', 'just accept\n'])
  })

  it('reads a plain value that goes on over more-indented lines', () => {
    const actual = parseYaml('roles:\n  builder: tests and everything\n    else that runs\n  reviewer: read only\n')


    assert.deepEqual(actual.roles, { builder: 'tests and everything else that runs', reviewer: 'read only' })
  })

  it('keeps a comma inside quotes in a flow list', () => {
    const actual = parseYaml('paths: [a, "b, c"]\n')


    assert.deepEqual(actual.paths, ['a', 'b, c'])
  })

  for (const [text, problem] of [
    ['human_gates:\n  - a\n   - b\n', /line 3: its indentation/],
    ['a:\n  b: 1\n    c: 2\n', /line 3: its indentation/],
    ['a:\n\tb: 1\n', /line 2: indent with spaces/],
    ['a:\n  just text\n', /line 2: expected "key: value"/],
  ]) {
    it(`refuses YAML it cannot read exactly (${JSON.stringify(text)}), so no entry is dropped without a word`, () => {
      const actual = () => parseYaml(text)


      assert.throws(actual, problem)
    })
  }
})
