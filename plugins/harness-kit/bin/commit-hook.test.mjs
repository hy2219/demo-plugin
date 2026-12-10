import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = join(dirname(fileURLToPath(import.meta.url)), 'commit-hook.sh')
const gitEnv = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

const installedRepository = (withHooks = true) => {
  const repository = mkdtempSync(join(tmpdir(), 'repository-'))
  spawnSync('git', ['init', '--quiet'], { cwd: repository, env: { ...process.env, ...gitEnv } })
  if (withHooks) {
    mkdirSync(join(repository, '.githooks'))
    writeFileSync(join(repository, '.githooks', 'pre-commit'), '#!/usr/bin/env bash\n', { mode: 0o755 })
  }
  return repository
}

const commitHook = (args, repository) => spawnSync('bash', [script, ...args], { cwd: repository, encoding: 'utf8', env: { ...process.env, ...gitEnv } })

const hooksPath = (repository) => spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: repository, encoding: 'utf8' }).stdout.trim()

describe('commit-hook', () => {
  it('enables the commit hook once the install wrote .githooks, with no toolchain needed', () => {
    const repository = installedRepository()


    const actual = commitHook([], repository)


    assert.equal(actual.status, 0)
    assert.equal(hooksPath(repository), '.githooks')
  })

  it('fails the install gate while the commit hook is not enabled', () => {
    const repository = installedRepository()


    const actual = commitHook(['--check'], repository)


    assert.equal(actual.status, 1)
    assert.match(actual.stderr, /commit hook is not enabled/)
  })

  it('passes the install gate once the commit hook is enabled', () => {
    const repository = installedRepository()
    commitHook([], repository)


    const actual = commitHook(['--check'], repository)


    assert.equal(actual.status, 0)
  })

  it('refuses to enable a commit hook that was never installed', () => {
    const repository = installedRepository(false)


    const actual = commitHook([], repository)


    assert.equal(actual.status, 1)
    assert.match(actual.stderr, /\.githooks/)
  })

  it('rejects an unknown option instead of guessing', () => {
    const repository = installedRepository()


    const actual = commitHook(['--hook'], repository)


    assert.equal(actual.status, 2)
    assert.match(actual.stderr, /usage/)
  })
})
