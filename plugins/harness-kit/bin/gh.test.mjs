import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, it } from 'node:test'
import { bundledGh, codespaceIn, ghCommand, listArgs, loginEnvironment, pathOfLoginShell, repoOf, sshArgs } from './gh.mjs'

const folder = () => mkdtempSync(join(tmpdir(), 'gh-'))

const program = (dir, name) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), '#!/bin/sh\n')
  chmodSync(join(dir, name), 0o755)
  return join(dir, name)
}

const cloneWith = (config) => {
  const root = folder()
  mkdirSync(join(root, '.git'))
  writeFileSync(join(root, '.git', 'config'), config)
  return root
}

describe('gh on the requester\'s machine', () => {
  it('runs without the session token, which lacks the codespace scope, and with the login shell\'s PATH', () => {
    const actual = loginEnvironment({ PATH: '/usr/bin:/bin', GH_TOKEN: 't', GITHUB_TOKEN: 'u', HOME: '/h' }, '/opt/tools/bin:/usr/bin')


    assert.deepEqual(actual, { PATH: ['/usr/bin:/bin', '/opt/tools/bin:/usr/bin'].join(delimiter), HOME: '/h' })
  })

  it('asks the login shell for its PATH, and gives none when it fails', () => {
    const calls = []
    const spawn = (...args) => {
      calls.push(args.slice(0, 2))
      return { status: 0, stdout: '/opt/homebrew/bin:/usr/bin' }
    }


    assert.equal(pathOfLoginShell(spawn, '/bin/zsh'), process.platform === 'win32' ? '' : '/opt/homebrew/bin:/usr/bin')
    assert.equal(pathOfLoginShell(() => ({ status: 1, stdout: '' }), '/bin/zsh'), '')
    assert.equal(pathOfLoginShell(spawn, ''), '')
  })

  it('takes gh from PATH, then the login shell, then the newest bundled one', () => {
    const home = folder()
    const onPath = program(join(folder(), 'bin'), 'gh')
    const inShell = program(join(folder(), 'bin'), 'gh')
    const caches = join(home, 'Library', 'Caches')
    program(join(caches, 'copilot-desktop-gh-2.9.0'), 'gh')
    const newest = program(join(caches, 'copilot-desktop-gh-2.103.3'), 'gh')
    const nowhere = { PATH: join(home, 'none') }


    assert.equal(ghCommand({ platform: 'darwin', env: { PATH: join(onPath, '..') }, home, shellPath: () => join(inShell, '..') }), onPath)
    assert.equal(ghCommand({ platform: 'darwin', env: nowhere, home, shellPath: () => join(inShell, '..') }), inShell)
    assert.equal(ghCommand({ platform: 'darwin', env: nowhere, home, shellPath: () => '' }), newest)
    assert.equal(ghCommand({ platform: 'darwin', env: nowhere, home: folder(), shellPath: () => '' }), null)
  })

  it('finds the bundled gh.exe under LOCALAPPDATA on Windows', () => {
    const local = folder()
    const exe = program(join(local, 'copilot-desktop-gh-2.103.3'), 'gh.exe')


    assert.equal(bundledGh({ platform: 'win32', home: folder(), env: { LOCALAPPDATA: local } }), exe)
  })
})

describe('the Codespace of this clone', () => {
  it('reads owner/name from the origin URL in .git/config, without a git binary', () => {
    assert.equal(repoOf(cloneWith('[remote "upstream"]\n\turl = https://github.com/other/fork.git\n[remote "origin"]\n\turl = https://github.com/acme/shop.git\n')), 'acme/shop')
    assert.equal(repoOf(cloneWith('[remote "origin"]\n\turl = git@github.com:acme/shop\n')), 'acme/shop')
    assert.equal(repoOf(cloneWith('[remote "origin"]\n\turl = https://example.com/acme/shop.git\n')), null)
    assert.equal(repoOf(folder()), null)
  })

  it('follows a worktree\'s .git file to the shared config', () => {
    const main = cloneWith('[remote "origin"]\n\turl = https://github.com/acme/shop.git\n')
    mkdirSync(join(main, '.git', 'worktrees', 'a'), { recursive: true })
    writeFileSync(join(main, '.git', 'worktrees', 'a', 'commondir'), '../..\n')
    const tree = folder()
    writeFileSync(join(tree, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'a')}\n`)


    assert.equal(repoOf(tree), 'acme/shop')
  })

  it('is the one whose display name is harness, reached over ssh without the ssh agent', () => {
    assert.deepEqual(listArgs('acme/shop'), ['codespace', 'list', '-R', 'acme/shop', '--json', 'name,displayName,state'])
    assert.deepEqual(codespaceIn([{ name: 'a', displayName: 'other' }, { name: 'b', displayName: 'harness', state: 'Available' }]), { name: 'b', displayName: 'harness', state: 'Available' })
    assert.equal(codespaceIn([]), null)
    assert.equal(codespaceIn(null), null)
    assert.deepEqual(sshArgs('b', ['state']), ['codespace', 'ssh', '-c', 'b', '--', '-o', 'IdentityAgent=none', 'bash', 'harness-kit/bin/in-codespace.sh', 'state'])
  })
})
