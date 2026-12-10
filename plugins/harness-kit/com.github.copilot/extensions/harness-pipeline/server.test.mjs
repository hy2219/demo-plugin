import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checksOf, codespaceOf, PAGE, remoteRunner, rootOf, STALE_AFTER_MS, startServer, stateOf } from './server.mjs'

const repositoryWith = (slices) => {
  const root = mkdtempSync(join(tmpdir(), 'server-'))
  mkdirSync(join(root, '.harness'))
  writeFileSync(join(root, '.harness', 'config.yml'), 'plugin: harness-kit@0.0.8\n')
  for (const [id, state] of slices) {
    mkdirSync(join(root, 'specs', id), { recursive: true })
    writeFileSync(join(root, 'specs', id, '.slice-state.json'), JSON.stringify(state))
  }
  return root
}

const ghAnswering = (error, stdout, calls = []) => (args, options, done) => {
  calls.push({ args, cwd: options.cwd })
  done(error, stdout)
}

const serving = async (root, state, use) => {
  const entry = await startServer(root, state)
  try {
    return await use(entry)
  } finally {
    await new Promise((done) => entry.server.close(() => done()))
  }
}

test('should find the repository root from a folder inside it given as repo', () => {
  const root = repositoryWith([['001-a', { stage: 1, cycles: [] }]])
  const nested = join(root, 'specs', '001-a')

  const actual = rootOf({ input: { repo: `  ${nested}  ` } })

  assert.equal(actual, root)
})

test('should skip a repo path that does not exist and use the session working directory', () => {
  const root = repositoryWith([])

  const actual = rootOf({ input: { repo: join(root, 'missing') }, workingDirectory: root })

  assert.equal(actual, root)
})

test('should fall back to the first existing folder when no candidate is inside a harness repository', () => {
  const plain = mkdtempSync(join(tmpdir(), 'server-'))
  const other = mkdtempSync(join(tmpdir(), 'server-'))

  const actual = rootOf({ input: { repo: plain }, cwd: other }, other)

  assert.equal(actual, plain)
})

test('should find no repository when no candidate folder exists', () => {
  const gone = join(tmpdir(), 'server-gone-folder')

  const actual = rootOf({ input: { repo: gone }, workingDirectory: 42, cwd: '  ' }, gone)

  assert.equal(actual, null)
})

test('should summarise pull request checks as failing over running over passing', () => {
  const failing = [{ conclusion: 'SUCCESS' }, { state: 'PENDING' }, { conclusion: 'FAILURE' }]
  const running = [{ conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS' }]
  const passing = [{ conclusion: 'SUCCESS' }, { state: 'SUCCESS' }]

  const actual = [checksOf([]), checksOf(failing), checksOf(running), checksOf(passing)]

  assert.deepEqual(actual, ['none', 'failing', 'running', 'passing'])
})

test("should read the repository's slices and its pull requests from gh in the repository", async () => {
  const root = repositoryWith([['001-a', { stage: 'done', cycles: [] }], ['002-b', { stage: 3, cycles: [{ id: 'T001' }], cycle: 0 }]])
  const calls = []
  const gh = ghAnswering(null, JSON.stringify([{ number: 7, title: 'Add b', state: 'OPEN', headRefName: 'b', url: 'https://example.com/7', statusCheckRollup: [{ conclusion: 'SUCCESS' }] }]), calls)

  const actual = await stateOf(root, gh)

  assert.deepEqual(actual.slices.map((slice) => slice.id), ['001-a', '002-b'])
  assert.equal(actual.active, '002-b')
  assert.deepEqual(actual.prs, [{ number: 7, title: 'Add b', state: 'OPEN', branch: 'b', url: 'https://example.com/7', checks: 'passing' }])
  assert.equal(calls[0].args[0], 'pr')
  assert.equal(calls[0].cwd, root)
})

test('should show no pull requests when gh fails and not ask gh again within the cache window', async () => {
  const root = repositoryWith([])
  const calls = []
  const gh = ghAnswering(new Error('gh: not logged in'), '', calls)

  const first = await stateOf(root, gh)
  const second = await stateOf(root, gh)

  assert.deepEqual(first.prs, [])
  assert.deepEqual(second.prs, [])
  assert.equal(calls.length, 1)
})

test('should listen on 127.0.0.1 only, on a free port', async () => {
  const root = repositoryWith([])

  const actual = await serving(root, async () => ({}), async ({ server, url, root: served }) => ({ address: server.address(), url, served }))

  assert.equal(actual.address.address, '127.0.0.1')
  assert.ok(actual.address.port > 0)
  assert.equal(actual.url, `http://127.0.0.1:${actual.address.port}/`)
  assert.equal(actual.served, root)
})

test('should serve the progress page at the root without caching', async () => {
  const root = repositoryWith([])

  const actual = await serving(root, async () => ({}), async ({ url }) => {
    const res = await fetch(url)
    return { status: res.status, type: res.headers.get('content-type'), cache: res.headers.get('cache-control'), body: await res.text() }
  })

  assert.equal(actual.status, 200)
  assert.equal(actual.type, 'text/html; charset=utf-8')
  assert.equal(actual.cache, 'no-store')
  assert.match(actual.body, /<title>Harness pipeline<\/title>/)
  assert.match(actual.body, /fetch\('\/api\/state'/)
})

test("should answer the state endpoint with the served repository's pipeline", async () => {
  const root = repositoryWith([['001-a', { stage: 1, cycles: [] }]])
  const state = (served) => stateOf(served, ghAnswering(null, '[]'))

  const actual = await serving(root, state, async ({ url }) => {
    const res = await fetch(new URL('api/state', url))
    return { status: res.status, type: res.headers.get('content-type'), body: await res.json() }
  })

  assert.equal(actual.status, 200)
  assert.equal(actual.type, 'application/json; charset=utf-8')
  assert.deepEqual(actual.body.slices.map((slice) => slice.id), ['001-a'])
  assert.deepEqual(actual.body.totals, { slices: 1, done: 0 })
})

test('should answer not found for any other path or method', async () => {
  const root = repositoryWith([])

  const actual = await serving(root, async () => ({}), async ({ url }) => {
    const other = await fetch(new URL('../../etc/passwd', url))
    const posted = await fetch(new URL('api/state', url), { method: 'POST' })
    return [other.status, await other.json(), posted.status]
  })

  assert.deepEqual(actual, [404, { error: 'not found' }, 404])
})

test('should answer a server error with the message when reading the state fails', async () => {
  const root = repositoryWith([])
  const state = async () => {
    throw new Error('specs unreadable')
  }

  const actual = await serving(root, state, async ({ url }) => {
    const res = await fetch(new URL('api/state', url))
    return { status: res.status, body: await res.json() }
  })

  assert.equal(actual.status, 500)
  assert.deepEqual(actual.body, { error: 'specs unreadable' })
})

const clonedFrom = (url) => {
  const root = repositoryWith([])
  mkdirSync(join(root, '.git'))
  writeFileSync(join(root, '.git', 'config'), `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`)
  return root
}

const codespaces = (state) => JSON.stringify([{ name: 'other-1', displayName: 'scratch', state: 'Available' }, { name: 'shop-x1', displayName: 'harness', state }])

test('shows the pipeline of the harness Codespace of the clone\'s GitHub repository, with its run, without a git binary or a local record', async () => {
  const root = clonedFrom('https://github.com/acme/shop.git')
  const remote = { slices: [{ id: '001-a' }], totals: { slices: 1, done: 0 }, run: { state: 'going', lines: ['stage 2'] } }
  const calls = []
  const gh = (args, options, done) => {
    calls.push(args)
    done(null, args[1] === 'list' && args[0] === 'codespace' ? codespaces('Available') : args[1] === 'ssh' ? JSON.stringify(remote) : '[]')
  }


  await stateOf(root, gh)
  const actual = await stateOf(root, gh)


  assert.deepEqual(actual.slices, [{ id: '001-a' }])
  const { receivedAt, updatedAt, ...codespace } = actual.codespace
  assert.deepEqual(codespace, { name: 'shop-x1', reachable: true, asleep: false, run: { state: 'going', lines: ['stage 2'] }, stale: false })
  assert.ok(Date.now() - Date.parse(receivedAt) < 5_000)
  assert.ok(Date.now() - Date.parse(updatedAt) < 5_000)
  assert.deepEqual(calls.find((args) => args[1] === 'list' && args[0] === 'codespace'), ['codespace', 'list', '-R', 'acme/shop', '--json', 'name,displayName,state'])
  assert.deepEqual(calls.find((args) => args[1] === 'ssh'), ['codespace', 'ssh', '-c', 'shop-x1', '--', '-o', 'IdentityAgent=none', 'bash', 'harness-kit/bin/in-codespace.sh', 'state'])
})

test('keeps the last board it received but marks it not current once the Codespace stops answering, never a local board instead', () => {
  const receivedAt = Date.parse('2026-12-04T10:00:00Z')
  const seen = { codespace: { name: 'shop-x3' }, state: { run: { state: 'going', lines: [] } }, reachable: false, asleep: false, receivedAt }


  const actual = codespaceOf(seen, receivedAt + 5_000)


  assert.equal(actual.stale, true)
  assert.equal(actual.receivedAt, '2026-12-04T10:00:00.000Z')
})

test('marks a board not current when the last answer is older than the refresh allows, even if the Codespace looks reachable', () => {
  const receivedAt = Date.parse('2026-12-04T10:00:00Z')
  const seen = { codespace: { name: 'shop-x4' }, state: { run: { state: 'going', lines: [] } }, reachable: true, receivedAt }


  assert.equal(codespaceOf(seen, receivedAt + STALE_AFTER_MS - 1).stale, false)
  assert.equal(codespaceOf(seen, receivedAt + STALE_AFTER_MS + 1).stale, true)
})

test('never wakes a stopped Codespace to read it', async () => {
  const root = clonedFrom('git@github.com:acme/shop.git')
  const calls = []
  const gh = (args, options, done) => {
    calls.push(args)
    done(null, args[0] === 'codespace' ? codespaces('Shutdown') : '[]')
  }


  const actual = await stateOf(root, gh)


  assert.ok(!calls.some((args) => args[1] === 'ssh'))
  assert.equal(actual.codespace.asleep, true)
  assert.equal(actual.codespace.name, 'shop-x1')
})

test('shows the local board when the repository has no harness Codespace yet', async () => {
  const root = clonedFrom('https://github.com/acme/empty')
  const gh = (args, options, done) => done(null, args[0] === 'codespace' ? '[]' : '[]')


  const actual = await stateOf(root, gh)


  assert.equal(actual.codespace, undefined)
  assert.deepEqual(actual.slices, [])
})

test('runs gh it found, without the session token that lacks the codespace scope, and reports no gh instead of failing', () => {
  const calls = []
  const run = (command, args, options, done) => {
    calls.push({ command, env: options.env })
    done(null, 'ok')
  }
  const found = remoteRunner(run, () => '/opt/gh/bin/gh', () => ({ PATH: '/usr/bin' }))
  const missing = remoteRunner(run, () => null, () => ({}))
  const answers = []


  found(['pr', 'list'], {}, (error, stdout) => answers.push([error, stdout]))
  missing(['pr', 'list'], {}, (error) => answers.push([error?.message]))


  assert.deepEqual(calls, [{ command: '/opt/gh/bin/gh', env: { PATH: '/usr/bin' } }])
  assert.deepEqual(answers, [[null, 'ok'], ['no gh']])
})

test('shows each slice\'s stage only on its board card, with no single stage row that cannot tell running slices apart', () => {
  assert.doesNotMatch(PAGE, /id="loop"/)
})

test('serves a page whose script parses, so the canvas is never a blank title', () => {
  const scripts = [...PAGE.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1])

  assert.ok(scripts.length > 0)
  for (const script of scripts) assert.doesNotThrow(() => new Function(script))
})

test('tells when the board last changed, not when the Codespace last answered with the same board', () => {
  const updatedAt = Date.parse('2026-12-04T10:00:00Z')
  const seen = { codespace: { name: 'shop-x5' }, state: { run: { state: 'going', lines: [] } }, reachable: true, receivedAt: updatedAt + 60_000, updatedAt }


  const actual = codespaceOf(seen, updatedAt + 61_000)


  assert.equal(actual.updatedAt, '2026-12-04T10:00:00.000Z')
  assert.equal(actual.stale, false)
})

test('shows a long note on a card as its first sentence with its question id, the whole note on hover', async () => {
  const script = PAGE.slice(PAGE.indexOf('<script>') + 8, PAGE.indexOf('</script>'))
  const brief = eval(script.match(/const brief = ([^\n]+)/)[1])


  const actual = [brief('stage 5 could not judge: Q-004: the reviewer needs to know whether the rule applies to fixtures. More.'), brief('Blocked by policy. Ask Q-007 later')]


  assert.deepEqual(actual, ['stage 5 could not judge: Q-004: the reviewer needs to kno…', 'Q-007 · Blocked by policy.'])
})
