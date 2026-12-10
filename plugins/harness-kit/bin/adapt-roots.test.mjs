import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'
import { adaptJson, adaptRoots, adaptYaml, readCapabilities, readRoots } from './adapt-roots.mjs'

const ADAPT_ROOTS = join(dirname(fileURLToPath(import.meta.url)), 'adapt-roots.mjs')

const config = (roots) => ['version: 1', 'product:', '  id: shop', '  roots: # package root directories', ...roots.map((line) => `    ${line}`), 'language:', '  user: ko', ''].join('\n')

describe('readRoots', () => {
  it('reads product.roots, unquoted and without comments or trailing slashes', () => {
    const text = config(['backend: server # api', 'frontend: "web/"', "ui: 'packages/ui'"])


    const actual = readRoots(text)


    assert.deepEqual(actual, { backend: 'server', frontend: 'web', ui: 'packages/ui', e2e: 'e2e' })
  })

  it('keeps the default roots when the configuration names none', () => {
    const actual = readRoots('version: 1\nproduct:\n  id: shop\n')


    assert.deepEqual(actual, { backend: 'backend', frontend: 'frontend', ui: 'ui', e2e: 'e2e' })
  })

  it('ignores a roots key outside product', () => {
    const actual = readRoots('paths:\n  roots:\n    frontend: web\nproduct:\n  id: shop\n')


    assert.equal(actual.frontend, 'frontend')
  })
})

describe('adaptRoots', () => {
  const roots = { backend: 'server', frontend: 'web', ui: 'packages/ui', e2e: 'acceptance' }

  it('rewrites the roots in an applyTo glob list', () => {
    const actual = adaptRoots('---\napplyTo: "ui/**,frontend/src/components/**,backend/**/*.kt"\n---\n', roots)


    assert.equal(actual, '---\napplyTo: "packages/ui/**,web/src/components/**,server/**/*.kt"\n---\n')
  })

  it('rewrites backticked and plain paths', () => {
    const actual = adaptRoots('Keep `frontend/src/mocks/handlers.ts` in step (`ui/`), and run e2e/tests first.\n', roots)


    assert.equal(actual, 'Keep `web/src/mocks/handlers.ts` in step (`packages/ui/`), and run acceptance/tests first.\n')
  })

  it('never rewrites a root inside a package name, a URL, a relative path or a longer word', () => {
    const text = 'Import `@harness/ui/button` from https://example.test/ui/x, ./frontend/x, my-frontend/x, build_ui/x and frontendx/y.\n'


    const actual = adaptRoots(text, roots)


    assert.equal(actual, text)
  })

  it('rewrites each root once, so swapped roots do not chain', () => {
    const actual = adaptRoots('frontend/a ui/b', { backend: 'backend', frontend: 'ui', ui: 'frontend', e2e: 'e2e' })


    assert.equal(actual, 'ui/a frontend/b')
  })

  it('leaves a root without a slash alone, because only a path prefix is a root', () => {
    const text = 'The frontend and the ui package; e2e tests.\n'


    const actual = adaptRoots(text, roots)


    assert.equal(actual, text)
  })

  it('changes nothing when the roots are the defaults', () => {
    const text = 'applyTo: "ui/**,frontend/src/**,backend/**,e2e/**"\n'


    const actual = adaptRoots(text, { backend: 'backend', frontend: 'frontend', ui: 'ui', e2e: 'e2e' })


    assert.equal(actual, text)
  })
})

describe('readCapabilities', () => {
  it('reads a flow list', () => {
    const actual = readCapabilities('version: 1\ncapabilities: [ui, design-system] # chosen\nproduct:\n  id: shop\n')


    assert.deepEqual(actual, ['ui', 'design-system'])
  })

  it('reads a block list', () => {
    const actual = readCapabilities('capabilities:\n  - ui\n  - "e2e"\nproduct:\n  id: shop\n')


    assert.deepEqual(actual, ['ui', 'e2e'])
  })
})

describe('adaptRoots in commands and patterns', () => {
  const roots = { backend: 'server', frontend: 'web', ui: 'ui', e2e: 'acceptance' }

  it('rewrites a root inside a regex alternation or a brace glob, and leaves the other members', () => {
    const actual = adaptRoots('"^(frontend|ui)/src/(.+)\\.(tsx?)$" and {e2e,ui}/**\n', roots)


    assert.equal(actual, '"^(web|ui)/src/(.+)\\.(tsx?)$" and {acceptance,ui}/**\n')
  })

  it('rewrites the directory of a cd command, with or without a slash', () => {
    const actual = adaptRoots('cd frontend && bunx vitest run {file}\ncd e2e/tests; cd backend\n', roots)


    assert.equal(actual, 'cd web && bunx vitest run {file}\ncd acceptance/tests; cd server\n')
  })

  it('rewrites a root after an anchor or a negation', () => {
    const actual = adaptRoots('"^backend/(.+)\\.kt$", "!frontend/src/x"', roots)


    assert.equal(actual, '"^server/(.+)\\.kt$", "!web/src/x"')
  })

  it('never rewrites an alternation that is not a path', () => {
    const text = '"^\\s*(it|test)(\\.each)?\\(" (frontend|ui) words\n'


    const actual = adaptRoots(text, roots)


    assert.equal(actual, text)
  })
})

describe('adaptYaml', () => {
  const roots = { backend: 'backend', frontend: 'web', ui: 'web/ui', e2e: 'e2e' }
  const text = [
    'capabilities: [ui, design-system, e2e]',
    'product:',
    '  design_system_package: "@harness/ui"',
    '  roots: # package root directories',
    '    backend: backend',
    '    frontend: web',
    '    ui: web/ui',
    'commands:',
    '  test_one:',
    '    frontend: cd frontend && bunx vitest run {file}',
    '    ui: cd ui && bunx vitest run {file}',
    'paths:',
    '  ui: [frontend, ui] # UI source roots',
    '  ui_catalog: ui/src/components',
    'human_gates:',
    '  - "ui/src/tokens.css"',
    '  - "frontend"',
    '',
  ].join('\n')

  it('rewrites commands, paths and gates, but never product.roots, a package name or a bare word outside paths', () => {
    const actual = adaptYaml(text, roots)


    assert.equal(
      actual,
      [
        'capabilities: [ui, design-system, e2e]',
        'product:',
        '  design_system_package: "@harness/ui"',
        '  roots: # package root directories',
        '    backend: backend',
        '    frontend: web',
        '    ui: web/ui',
        'commands:',
        '  test_one:',
        '    frontend: cd web && bunx vitest run {file}',
        '    ui: cd web/ui && bunx vitest run {file}',
        'paths:',
        '  ui: [web, web/ui] # UI source roots',
        '  ui_catalog: web/ui/src/components',
        'human_gates:',
        '  - "web/ui/src/tokens.css"',
        '  - "frontend"',
        '',
      ].join('\n'),
    )
  })

  it('never rewrites product.roots, even a new root under a default one', () => {
    const text = 'product:\n  roots:\n    frontend: web\n    ui: frontend/ui\npaths:\n  ui_catalog: frontend/ui/src\n'


    const actual = adaptYaml(text, { backend: 'backend', frontend: 'web', ui: 'frontend/ui', e2e: 'e2e' })


    assert.equal(actual, 'product:\n  roots:\n    frontend: web\n    ui: frontend/ui\npaths:\n  ui_catalog: web/ui/src\n')
  })

  it('rewrites a bare root in a block list under paths', () => {
    const actual = adaptYaml('paths:\n  ui:\n    - frontend\n    - "ui"\n', roots)


    assert.equal(actual, 'paths:\n  ui:\n    - web\n    - "web/ui"\n')
  })

  it('changes nothing with the default roots', () => {
    const actual = adaptYaml(text, { backend: 'backend', frontend: 'frontend', ui: 'ui', e2e: 'e2e' })


    assert.equal(actual, text)
  })
})

describe('adaptJson', () => {
  const roots = { backend: 'backend', frontend: 'web', ui: 'ui', e2e: 'e2e' }
  const marker = {
    config: { product: { roots: { frontend: 'frontend' } }, commands: { test_one: { frontend: 'cd frontend && bunx vitest run {file}' } }, paths: { ui: ['frontend'] } },
    code_rules: { unit_test_pairs: [{ source: '^(frontend|ui)/src/(.+)\\.(tsx?)$', tests: ['$1/src/$2.test.$3'] }], unit_test_exempt: { 'frontend/src/main.tsx': 'entry point' } },
  }
  const rules = {
    implementation: ['backend/**/*.kt', 'frontend/src/**/*.{ts,tsx}'],
    unit_test_exempt: { 'frontend/src/main.tsx': 'entry point' },
    capability_markers: {
      ui: marker,
      'design-system': { config: { product: { design_system_package: '@harness/ui' } }, code_rules: { implementation: ['frontend/src/**/*.{ts,tsx}'] } },
    },
  }

  it('rewrites keys and values of the repository rules and of the chosen capabilities, and leaves the others as the manifest has them', () => {
    const actual = JSON.parse(adaptJson(JSON.stringify(rules), roots, ['ui']))


    assert.deepEqual(actual, {
      implementation: ['backend/**/*.kt', 'web/src/**/*.{ts,tsx}'],
      unit_test_exempt: { 'web/src/main.tsx': 'entry point' },
      capability_markers: {
        ui: {
          config: { product: { roots: { frontend: 'frontend' } }, commands: { test_one: { frontend: 'cd web && bunx vitest run {file}' } }, paths: { ui: ['web'] } },
          code_rules: { unit_test_pairs: [{ source: '^(web|ui)/src/(.+)\\.(tsx?)$', tests: ['$1/src/$2.test.$3'] }], unit_test_exempt: { 'web/src/main.tsx': 'entry point' } },
        },
        'design-system': rules.capability_markers['design-system'],
      },
    })
  })

  it('returns the text unchanged with the default roots', () => {
    const text = JSON.stringify(rules)


    const actual = adaptJson(text, { backend: 'backend', frontend: 'frontend', ui: 'ui', e2e: 'e2e' }, ['ui'])


    assert.equal(actual, text)
  })
})

describe('adapt-roots command', () => {
  const repository = (roots, files) => {
    const root = mkdtempSync(join(tmpdir(), 'adapt-roots-'))
    mkdirSync(join(root, '.harness'), { recursive: true })
    writeFileSync(join(root, '.harness', 'config.yml'), config(roots))
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    return root
  }
  const adapt = (root, files) => spawnSync('node', [ADAPT_ROOTS, ...files], { cwd: root, encoding: 'utf8' })

  it('rewrites the given files in place with the roots from .harness/config.yml', () => {
    const root = repository(['frontend: web'], {
      '.github/instructions/frontend.instructions.md': '---\napplyTo: "frontend/src/**/*.ts"\n---\n',
      '.github/agents/reviewer.agent.md': 'Mocks: `frontend/src/mocks/handlers.ts`.\n',
    })


    const result = adapt(root, ['.github/instructions/frontend.instructions.md', '.github/agents/reviewer.agent.md'])


    assert.equal(result.status, 0, result.stderr)
    assert.equal(readFileSync(join(root, '.github/instructions/frontend.instructions.md'), 'utf8'), '---\napplyTo: "web/src/**/*.ts"\n---\n')
    assert.equal(readFileSync(join(root, '.github/agents/reviewer.agent.md'), 'utf8'), 'Mocks: `web/src/mocks/handlers.ts`.\n')
    assert.match(result.stdout, /adapted 2 file/)
  })

  it('adapts .harness/config.yml, .harness/code-rules.json and the setup workflow, keeping product.roots', () => {
    const root = repository(['frontend: web'], {
      '.harness/code-rules.json': JSON.stringify({ implementation: ['frontend/src/**/*.ts'], capability_markers: { ui: { code_rules: { implementation: ['frontend/src/**/*.ts'] } } } }),
      '.github/workflows/copilot-setup-steps.yml': "      - if: hashFiles('frontend/package.json') != ''\n        run: cd frontend && bun install\n",
    })
    writeFileSync(join(root, '.harness', 'config.yml'), `capabilities: [ui]\n${config(['frontend: web'])}paths:\n  ui: [frontend]\n`)


    const result = adapt(root, ['.harness/config.yml', '.harness/code-rules.json', '.github/workflows/copilot-setup-steps.yml'])


    assert.equal(result.status, 0, result.stderr)
    assert.equal(readFileSync(join(root, '.harness', 'config.yml'), 'utf8'), `capabilities: [ui]\n${config(['frontend: web'])}paths:\n  ui: [web]\n`)
    assert.deepEqual(JSON.parse(readFileSync(join(root, '.harness', 'code-rules.json'), 'utf8')), {
      implementation: ['web/src/**/*.ts'],
      capability_markers: { ui: { code_rules: { implementation: ['web/src/**/*.ts'] } } },
    })
    assert.equal(readFileSync(join(root, '.github/workflows/copilot-setup-steps.yml'), 'utf8'), "      - if: hashFiles('web/package.json') != ''\n        run: cd web && bun install\n")
  })

  it('leaves the files untouched with the default roots', () => {
    const text = '---\napplyTo: "frontend/src/**/*.ts"\n---\n'
    const root = repository(['backend: backend', 'frontend: frontend'], { 'a.instructions.md': text })


    const result = adapt(root, ['a.instructions.md'])


    assert.equal(result.status, 0, result.stderr)
    assert.equal(readFileSync(join(root, 'a.instructions.md'), 'utf8'), text)
    assert.match(result.stdout, /adapted 0 file/)
  })

  it('fails without .harness/config.yml', () => {
    const root = mkdtempSync(join(tmpdir(), 'adapt-roots-'))
    writeFileSync(join(root, 'a.md'), 'frontend/x\n')


    const result = adapt(root, ['a.md'])


    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /\.harness\/config\.yml/)
  })
})
