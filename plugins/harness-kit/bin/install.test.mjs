import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { codespaceFiles, install, status, withReferenceAccess, writtenByInstall } from './install.mjs'

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'install.mjs')
const MANIFEST = [
  'stack: pack',
  'capabilities:',
  '  always:',
  '    instructions: [code-rules, security]',
  '  backend:',
  '    instructions: [backend-rules]',
  '  database:',
  '    instructions: [database-rules]',
  '  web:',
  '    instructions: [web-rules]',
  '',
].join('\n')
const PACK = { files: { 'toolchain.yml': '.harness/toolchain.yml', 'bin/bootstrap-tools.sh': '.harness/bin/bootstrap-tools.sh', 'hooks/quick-check.sh': 'scripts/agent-hooks/quick-check.sh', 'devcontainer.json': '.devcontainer/devcontainer.json' }, gitleaks_allow: ['vendor/', 'lock\\.file$'] }

const write = (root, path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const text = (root, path) => readFileSync(join(root, path), 'utf8')

const repositoryWithReference = () => {
  const root = mkdtempSync(join(tmpdir(), 'install-'))
  write(root, '.harness/reference/harness.manifest.yml', MANIFEST)
  write(root, '.harness/reference/pack/pack.json', JSON.stringify(PACK))
  write(root, '.harness/reference/pack/toolchain.yml', 'tools: []\n')
  write(root, '.harness/reference/pack/devcontainer.json', '{}\n')
  write(root, '.harness/reference/pack/bin/bootstrap-tools.sh', '#!/usr/bin/env bash\n')
  write(root, '.harness/reference/pack/hooks/quick-check.sh', '#!/usr/bin/env bash\n')
  write(root, '.harness/reference/pack/instructions/backend-rules.md', '---\napplyTo: "backend/**"\n---\nRules for `backend/src`.\n')
  write(root, '.harness/reference/pack/instructions/database-rules.md', 'database\n')
  write(root, '.harness/reference/pack/instructions/web-rules.md', 'web\n')
  write(root, '.harness/reference/.harness/presets/harness-slice/preset.yml', 'preset:\n  id: harness-slice\n')
  write(root, '.harness/reference/.harness/presets/harness-slice/commands/speckit.tasks.md', '---\ndescription: tasks\n---\n')
  return root
}

describe('install', () => {
  it('copies the templates, the engines without their tests, the agents and the stack pack files', () => {
    const root = repositoryWithReference()


    const actual = install(root, { mode: 'install' })


    assert.deepEqual(actual.problems, [])
    for (const path of ['AGENTS.md', '.harness/config.yml', '.harness/presets/harness-slice/preset.yml', '.harness/bin/slice.mjs', '.github/agents/builder.agent.md', '.harness/toolchain.yml', 'scripts/agent-hooks/quick-check.sh']) {
      assert.ok(existsSync(join(root, path)), path)
    }
    assert.ok(!existsSync(join(root, '.harness/bin/install.test.mjs')))
    for (const name of ['codespace.mjs', 'gh.mjs', 'in-codespace.sh', 'handback-pr.sh', 'usage.mjs']) assert.ok(!existsSync(join(root, '.harness/bin', name)), name)
  })

  it('writes the spec-kit preset from the reference, and refuses a reference without one', () => {
    const root = repositoryWithReference()
    const bare = repositoryWithReference()
    rmSync(join(bare, '.harness/reference/.harness/presets'), { recursive: true })


    const actual = install(root, { mode: 'install' })
    const refused = install(bare, { mode: 'install' })


    assert.deepEqual(actual.problems, [])
    assert.equal(text(root, '.harness/presets/harness-slice/preset.yml'), 'preset:\n  id: harness-slice\n')
    assert.equal(text(root, '.harness/presets/harness-slice/commands/speckit.tasks.md'), '---\ndescription: tasks\n---\n')
    assert.match(refused.problems.join('\n'), /spec-kit preset/)
  })

  it('writes the instructions of always, backend and the chosen capabilities only, from the plugin or the stack pack', () => {
    const root = repositoryWithReference()


    install(root, { mode: 'install', ids: ['database'] })


    assert.match(text(root, '.github/instructions/security.instructions.md'), /applyTo/)
    assert.equal(text(root, '.github/instructions/database-rules.instructions.md'), 'database\n')
    assert.ok(existsSync(join(root, '.github/instructions/backend-rules.instructions.md')))
    assert.ok(!existsSync(join(root, '.github/instructions/web-rules.instructions.md')))
  })

  it('makes the hooks and shell engines executable', () => {
    const root = repositoryWithReference()


    install(root, { mode: 'install' })


    for (const path of ['scripts/agent-hooks/stop-gate.sh', 'scripts/agent-hooks/quick-check.sh', '.githooks/pre-commit', '.harness/bin/commit-hook.sh']) {
      assert.ok(statSync(join(root, path)).mode & 0o100, path)
    }
  })

  it('adds the stack pack gitleaks_allow paths and the scratch and fetched-reference ignores once', () => {
    const root = repositoryWithReference()
    write(root, '.gitignore', 'build/')


    install(root, { mode: 'install' })
    install(root, { mode: 'install' })


    assert.equal(text(root, '.gitleaks.toml').split("'''vendor/'''").length, 2)
    assert.match(text(root, '.gitleaks.toml'), /, '''lock\\\.file\$''']\n/)
    assert.equal(text(root, '.gitignore'), 'build/\n.scratch/*\n!.scratch/domain/\n.harness/reference/\n')
  })

  it('writes nothing on a second run', () => {
    const root = repositoryWithReference()
    install(root, { mode: 'install', ids: ['database'] })


    const actual = install(root, { mode: 'update' })


    assert.deepEqual(actual.actions.filter(({ verb }) => verb !== 'unchanged' && verb !== 'kept'), [])
    assert.deepEqual(actual.chosen, ['always', 'backend'])
  })

  it('keeps the repository-owned files on update and refreshes every plugin-owned one', () => {
    const root = repositoryWithReference()
    install(root, { mode: 'install' })
    write(root, '.harness/config.yml', 'plugin: local\ncapabilities: [web]\n')
    write(root, '.harness/code-rules.json', '{"legacy": ["a"]}\n')
    write(root, 'AGENTS.md', 'edited by hand\n')


    const actual = install(root, { mode: 'update' })


    assert.equal(text(root, '.harness/config.yml'), 'plugin: local\ncapabilities: [web]\n')
    assert.equal(text(root, '.harness/code-rules.json'), '{"legacy": ["a"]}\n')
    assert.notEqual(text(root, 'AGENTS.md'), 'edited by hand\n')
    assert.ok(actual.actions.some(({ verb, path }) => verb === 'replaced' && path === 'AGENTS.md'))
    assert.ok(existsSync(join(root, '.github/instructions/web-rules.instructions.md')))
  })

  it('adapts the instructions and agents to product.roots', () => {
    const root = repositoryWithReference()
    write(root, '.harness/config.yml', 'product:\n  roots:\n    backend: server\ncapabilities: []\n')


    install(root, { mode: 'update' })


    assert.equal(text(root, '.github/instructions/backend-rules.instructions.md'), '---\napplyTo: "server/**"\n---\nRules for `server/src`.\n')
  })

  it('refuses without the reference, with an unknown capability, or an update without a harness', () => {
    const empty = mkdtempSync(join(tmpdir(), 'install-'))
    const root = repositoryWithReference()


    const actual = [install(empty, { mode: 'install' }), install(root, { mode: 'install', ids: ['queue'] }), install(root, { mode: 'update' })]


    assert.match(actual[0].problems[0], /harness\.manifest\.yml is missing; fetch the reference first/)
    assert.match(actual[1].problems[0], /unknown capability queue/)
    assert.match(actual[2].problems[0], /run install/)
    assert.ok(!existsSync(join(root, 'AGENTS.md')))
  })

  it('installs a repository that follows its own code from the plugin alone: no fetched reference, no stack pack', () => {
    const root = mkdtempSync(join(tmpdir(), 'install-'))


    const actual = install(root, { mode: 'install', self: true })
    const again = install(root, { mode: 'update' })


    assert.deepEqual([actual.problems, actual.chosen, again.problems], [[], ['always', 'backend'], []])
    assert.match(text(root, '.harness/config.yml'), /^  repo: self/m)
    for (const path of ['.harness/presets/harness-slice/preset.yml', '.harness/presets/harness-slice/commands/speckit.plan.md', '.github/instructions/code-rules.instructions.md', '.harness/bin/slice.mjs']) assert.ok(existsSync(join(root, path)), path)
    for (const path of ['.harness/toolchain.yml', 'scripts/agent-hooks/quick-check.sh', '.devcontainer/devcontainer.json']) assert.ok(!existsSync(join(root, path)), path)
    assert.ok(again.actions.every(({ verb }) => verb === 'kept' || verb === 'unchanged'))
  })

  it('turns an installed repository to its own code when asked, keeping the rest of its configuration', () => {
    const root = repositoryWithReference()
    install(root, { mode: 'install' })
    write(root, '.harness/config.yml', text(root, '.harness/config.yml').replace('id: ""', 'id: shop'))


    const actual = install(root, { mode: 'update', self: true })


    assert.deepEqual(actual.actions.filter(({ verb }) => verb === 'merged').map(({ path, detail }) => `${path} ${detail}`), ['.harness/config.yml reference.repo self'])
    assert.match(text(root, '.harness/config.yml'), /^  repo: self[\s\S]*id: shop/m)
  })

  it('names every file it writes as one a harness update may change without a slice, and nothing else', () => {
    const root = repositoryWithReference()
    const { actions } = install(root, { mode: 'install', ids: ['database'] })


    const actual = writtenByInstall(root)


    assert.deepEqual(actions.map(({ path }) => path).filter((path) => !actual(path)), [])
    assert.ok(!actual('.github/workflows/ci.yml'))
  })

  it('records the stack pack files it writes, so the guard knows them in CI where the reference is not fetched', () => {
    const root = repositoryWithReference()
    install(root, { mode: 'install', ids: ['database'] })
    rmSync(join(root, '.harness', 'reference'), { recursive: true, force: true })


    const actual = writtenByInstall(root)


    assert.ok(text(root, '.harness/pack-files').trim().split('\n').every((path) => actual(path)))
    assert.ok(!actual('.github/workflows/ci.yml'))
  })

  it('keeps the Codespace definition the repository adapted on update, since features add services and ports to it', () => {
    const root = repositoryWithReference()
    install(root, { mode: 'install' })
    writeFileSync(join(root, '.devcontainer', 'devcontainer.json'), '{ "forwardPorts": [9999] }\n')


    const actual = install(root, { mode: 'update' })


    assert.deepEqual([text(root, '.devcontainer/devcontainer.json'), actual.actions.find(({ path }) => path === '.devcontainer/devcontainer.json').verb], ['{ "forwardPorts": [9999] }\n', 'kept'])
  })

  it('writes the stack pack Codespace definition before the first Codespace, asking to read a reference of the same owner, so the install then changes nothing it is built from', () => {
    const root = mkdtempSync(join(tmpdir(), 'install-'))
    const reference = repositoryWithReference()
    mkdirSync(join(root, '.scratch'), { recursive: true })
    spawnSync('cp', ['-R', join(reference, '.harness/reference'), join(root, '.scratch/reference')])
    spawnSync('git', ['init', '-q'], { cwd: root })
    spawnSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/shop.git'], { cwd: root })


    const actual = codespaceFiles(root, 'acme/ref@v1.0.0', () => false)
    const built = ['.devcontainer/devcontainer.json', '.harness/toolchain.yml', '.harness/bin/bootstrap-tools.sh'].map((path) => text(root, path))
    mkdirSync(join(root, '.harness'), { recursive: true })
    spawnSync('cp', ['-R', join(reference, '.harness/reference'), join(root, '.harness/reference')])
    write(root, '.harness/reference/.harness-ref', 'acme/ref@v1.0.0\n')
    const installed = install(root, { mode: 'install' })


    assert.deepEqual(actual.actions.map(({ path }) => path).sort(), ['.devcontainer/devcontainer.json', '.gitignore', '.harness/bin/bootstrap-tools.sh', '.harness/toolchain.yml'])
    assert.equal(text(root, '.gitignore'), '.scratch/*\n!.scratch/domain/\n.harness/reference/\n')
    assert.deepEqual(JSON.parse(built[0]), { customizations: { codespaces: { repositories: { 'acme/ref': { permissions: { contents: 'read' } } } } }, containerEnv: { HARNESS_REFERENCE: 'acme/ref@v1.0.0' } })
    assert.ok(statSync(join(root, '.harness/bin/bootstrap-tools.sh')).mode & 0o100)
    assert.deepEqual(['.devcontainer/devcontainer.json', '.harness/toolchain.yml', '.harness/bin/bootstrap-tools.sh'].map((path) => text(root, path)), built)
    assert.deepEqual(installed.actions.filter(({ path }) => path === '.devcontainer/devcontainer.json').map(({ verb }) => verb), ['kept'])
  })

  it('keeps a Codespace definition the repository already has, and refuses without a reference or a tag', () => {
    const root = mkdtempSync(join(tmpdir(), 'install-'))
    write(root, '.devcontainer/devcontainer.json', '{ "forwardPorts": [9999] }\n')
    const reference = repositoryWithReference()
    mkdirSync(join(root, '.scratch'), { recursive: true })
    spawnSync('cp', ['-R', join(reference, '.harness/reference'), join(root, '.scratch/reference')])


    const kept = codespaceFiles(root, 'acme/ref@v1.0.0')
    const untagged = codespaceFiles(root, 'acme/ref')
    const missing = codespaceFiles(mkdtempSync(join(tmpdir(), 'install-')), 'acme/ref@v1.0.0')


    assert.deepEqual([kept.actions.map(({ verb, path }) => `${verb} ${path}`), text(root, '.devcontainer/devcontainer.json')], [['kept .devcontainer/devcontainer.json', 'merged .gitignore'], '{ "forwardPorts": [9999] }\n'])
    assert.match(untagged.problems[0], /install\.mjs codespace <owner\/name>@<tag>/)
    assert.match(missing.problems[0], /\.scratch\/reference\/harness\.manifest\.yml is missing/)
  })

  it('writes no Codespace definition for a repository that follows its own code, and still keeps .scratch out of git', () => {
    const bare = mkdtempSync(join(tmpdir(), 'install-'))
    const own = mkdtempSync(join(tmpdir(), 'install-'))
    write(own, '.devcontainer/devcontainer.json', '{ "forwardPorts": [9999] }\n')


    const actual = [codespaceFiles(bare, 'self'), codespaceFiles(own, 'self')]


    assert.deepEqual(actual.map(({ problems, actions }) => [problems, actions.map(({ verb, path }) => `${verb} ${path}`)]), [[[], ['merged .gitignore']], [[], ['merged .gitignore']]])
    assert.deepEqual([existsSync(join(bare, '.devcontainer')), text(own, '.devcontainer/devcontainer.json')], [false, '{ "forwardPorts": [9999] }\n'])
    assert.match(actual[0].notes[0], /GitHub's default image/)
    assert.match(actual[1].notes[0], /keeps its own Codespace definition/)
  })

  it('asks for no access to a reference of another owner, keeps an existing grant, and names a definition it cannot read', () => {
    assert.deepEqual(withReferenceAccess('{}', 'other/ref', 'acme/shop'), { text: '{}' })
    assert.deepEqual(withReferenceAccess('{"customizations":{"codespaces":{"repositories":{"acme/ref":"read-all"}}}}', 'acme/ref', 'acme/shop').added, undefined)
    assert.match(withReferenceAccess('{ // comment\n}', 'acme/ref', 'acme/shop').note, /not plain JSON: add read access to acme\/ref/)
  })

  it('asks for no access to a reference anyone can read, so the requester approves nothing', () => {
    const actual = withReferenceAccess('{}', 'acme/ref', 'acme/shop', () => true)

    assert.deepEqual(actual, { text: '{}' })
  })

  it('asks to read a reference of the same owner that is not open to everyone', () => {
    const actual = withReferenceAccess('{}', 'acme/ref', 'acme/shop', () => false)

    assert.equal(actual.added, 'acme/ref')
  })

  it('prints what it wrote and kept, and exits 1 on a refusal', () => {
    const root = repositoryWithReference()
    const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8' })


    const first = run('install')
    const second = run('update')
    const refused = run('update', 'queue')


    assert.equal(first.status, 0)
    assert.match(first.stdout, /wrote {4}AGENTS\.md/)
    assert.match(second.stdout, /kept {5}\.harness\/config\.yml \(repository-owned/)
    assert.match(second.stdout, /next: node \.harness\/bin\/capabilities\.mjs apply/)
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /nothing written/)
  })
})

describe('status', () => {
  const tracked = (files) => {
    const root = mkdtempSync(join(tmpdir(), 'install-'))
    spawnSync('git', ['init', '--quiet'], { cwd: root })
    for (const [path, body] of Object.entries(files)) write(root, path, body)
    return root
  }

  it('calls a repository with nothing but its readme, licence and Codespace definition empty', () => {
    const root = tracked({ 'README.md': '# shop\n', LICENSE: 'MIT\n', '.devcontainer/devcontainer.json': '{}\n', '.gitignore': '.scratch/*\n' })


    const actual = status(root)


    assert.deepEqual([actual.state, actual.lines.length], ['empty', 1])
    assert.match(actual.lines[0], /^empty: .*skill harness-start §1/)
  })

  it('lists what a repository with code already runs, so commands are taken from it before anyone is asked', () => {
    const root = tracked({
      'src/cart.ts': 'export const total = 0\n',
      'package.json': JSON.stringify({ scripts: { test: 'run tests', lint: 'run lint' } }),
      'web/package.json': JSON.stringify({ scripts: { dev: 'serve' } }),
      Makefile: 'VERSION := 1\ntest: build\n\tgo test\nbuild:\n\tgo build\n',
      justfile: 'set shell := ["bash"]\naccept target="local":\n    run {{target}}\n',
    })


    const actual = status(root)


    assert.equal(actual.state, 'code')
    assert.match(actual.lines[0], /^code: 5 files and no harness\. skill harness-start, Existing code: ask whether to follow this repository's own code \(install --self\) or a reference/)
    assert.deepEqual(actual.lines.slice(2), ['  Makefile: test, build', '  justfile: accept', '  package.json: test, lint', '  web/package.json: dev'])
  })

  it('says to ask how the code is run when it finds no recipe', () => {
    const actual = status(tracked({ 'main.py': 'print(1)\n' }))


    assert.match(actual.lines[1], /ask the requester how to check, test and run this code/)
  })

  it('tells an installed repository from one set up for another plugin version, and names what it follows', () => {
    const current = tracked({})
    install(current, { mode: 'install', self: true })
    const behind = tracked({})
    install(behind, { mode: 'install', self: true })
    write(behind, '.harness/config.yml', text(behind, '.harness/config.yml').replace(/^plugin: .*$/m, 'plugin: harness-kit@0.0.0'))
    const fetched = repositoryWithReference()
    write(fetched, '.harness/reference/.harness-ref', 'acme/ref@v1.0.0\n')
    install(fetched, { mode: 'install' })


    const actual = [status(current), status(behind), status(fetched)]


    assert.deepEqual(actual.map(({ state }) => state), ['installed', 'outdated', 'installed'])
    assert.match(actual[0].lines[0], /following its own code\. A request goes to harness-loop/)
    assert.match(actual[1].lines[0], /^outdated: set up for harness-kit 0\.0\.0, the plugin is \d+\.\d+\.\d+.*skill harness-start, Update/)
    assert.match(actual[2].lines[0], /following acme\/ref@v1\.0\.0/)
  })

  it('prints the state from the command line without writing anything', () => {
    const root = tracked({ 'main.py': 'print(1)\n' })


    const actual = spawnSync('node', [CLI, 'status'], { cwd: root, encoding: 'utf8' })


    assert.deepEqual([actual.status, existsSync(join(root, '.harness'))], [0, false])
    assert.match(actual.stdout, /^code: 1 files and no harness/)
  })
})
