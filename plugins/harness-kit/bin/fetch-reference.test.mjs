import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = join(dirname(fileURLToPath(import.meta.url)), 'fetch-reference.sh')

const gitThat = (body) => {
  const bin = mkdtempSync(join(tmpdir(), 'fake-git-'))
  const git = join(bin, 'git')
  writeFileSync(git, `#!/bin/sh\n${body}\n`)
  chmodSync(git, 0o755)
  return bin
}
const gitThatCannotReachTheReference = () => gitThat('echo "fatal: repository not found" >&2; exit 128')
const HARNESS_REFERENCE = 'mkdir -p "$last/pack" && printf "stack: pack\\n" > "$last/harness.manifest.yml" && echo {} > "$last/pack/pack.json"'
const gitThatClones = () => gitThat(`for last; do :; done; ${HARNESS_REFERENCE}`)
const gitThatClonesAPlainRepository = () => gitThat('for last; do :; done; mkdir -p "$last" && echo app > "$last/README.md"')
const gitThatListsTags = (tags) =>
  gitThat(`if [ "$1" = ls-remote ]; then printf '${tags.map((tag) => `0000\\trefs/tags/${tag}\\n`).join('')}'; exit 0; fi; for last; do :; done; echo "$@" > "$HOME/clone-args"; ${HARNESS_REFERENCE}`)

const fetchReference = (args, fakeGitBin, reference = ['owner/reference', 'v1.0.0']) => {
  const project = mkdtempSync(join(tmpdir(), 'project-'))
  mkdirSync(join(project, '.harness'))
  const actual = spawnSync('bash', [script, ...args, ...reference], {
    cwd: project,
    encoding: 'utf8',
    env: { PATH: `${fakeGitBin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: project },
  })
  return { ...actual, project }
}

describe('fetch-reference', () => {
  it('fails when the reference cannot be fetched, so an agent session never starts without its examples', () => {
    const actual = fetchReference([], gitThatCannotReachTheReference())


    assert.equal(actual.status, 1)
    assert.match(actual.stderr, /HARNESS_REFERENCE_TOKEN/)
  })

  it('fetches nothing for a repository that follows its own code, with or without --optional', () => {
    const actual = [fetchReference([], gitThatCannotReachTheReference(), ['self']), fetchReference(['--optional'], gitThatCannotReachTheReference(), ['self'])]


    assert.deepEqual(actual.map(({ status }) => status), [0, 0])
    assert.match(actual[0].stdout, /follows its own code, so there is nothing to fetch/)
    assert.ok(!existsSync(join(actual[0].project, '.harness', 'reference')))
  })

  it('only warns with --optional, because builds and tests never need the reference and an Actions run gets no Agents secret', () => {
    const actual = fetchReference(['--optional'], gitThatCannotReachTheReference())


    assert.equal(actual.status, 0)
    assert.match(actual.stdout, /::warning::/)
    assert.equal(existsSync(join(actual.project, '.harness/reference')), false)
  })

  it('still fetches the reference with --optional when it can', () => {
    const actual = fetchReference(['--optional'], gitThatClones())


    assert.equal(actual.status, 0)
    assert.equal(readFileSync(join(actual.project, '.harness/reference/.harness-ref'), 'utf8'), 'owner/reference@v1.0.0\n')
  })

  it('lists every reference file in FILES, because search tools skip the git-ignored folder and a reader needs exact paths', () => {
    const actual = fetchReference([], gitThat(`for last; do :; done; ${HARNESS_REFERENCE} && mkdir -p "$last/backend/src" && echo b > "$last/backend/src/A.kt"`))


    assert.equal(actual.status, 0)
    assert.equal(readFileSync(join(actual.project, '.harness/reference/FILES'), 'utf8'), 'backend/src/A.kt\nharness.manifest.yml\npack/pack.json\n')
  })

  it('keeps the reference\'s own agent rules as reading material only, so they are never loaded as this repository\'s rules', () => {
    const actual = fetchReference([], gitThat(`for last; do :; done; ${HARNESS_REFERENCE} && mkdir -p "$last/.github/instructions" && echo a > "$last/AGENTS.md" && echo c > "$last/.github/copilot-instructions.md" && echo i > "$last/.github/instructions/tests.instructions.md"`))


    assert.equal(actual.status, 0)
    assert.equal(
      readFileSync(join(actual.project, '.harness/reference/FILES'), 'utf8'),
      '.github/copilot-instructions.reference.md\n.github/instructions/tests.instructions.reference.md\nAGENTS.reference.md\nharness.manifest.yml\npack/pack.json\n',
    )
  })

  it('takes the newest release tag when no tag is given, so the requester only has to name the repository', () => {
    const actual = fetchReference([], gitThatListsTags(['v0.0.9', 'v0.0.10', 'v0.0.2', 'nightly']), ['owner/reference'])


    assert.equal(actual.status, 0)
    assert.match(readFileSync(join(actual.project, 'clone-args'), 'utf8'), /--branch v0\.0\.10 /)
    assert.equal(readFileSync(join(actual.project, '.harness/reference/.harness-ref'), 'utf8'), 'owner/reference@v0.0.10\n')
  })

  it('fails when the repository has no release tag to take', () => {
    const actual = fetchReference([], gitThatListsTags(['nightly']), ['owner/reference', 'latest'])


    assert.equal(actual.status, 1)
    assert.match(actual.stderr, /no release tag/)
  })

  it('refuses a repository without a stack pack, because every later step reads the manifest and the pack', () => {
    const actual = fetchReference([], gitThatClonesAPlainRepository())


    assert.equal(actual.status, 1)
    assert.match(actual.stderr, /not a harness reference/)
    assert.equal(existsSync(join(actual.project, '.harness/reference')), false)
  })

  it('adds the reference folder to .gitignore on its own line, even when the last line has no newline', () => {
    const project = mkdtempSync(join(tmpdir(), 'project-'))
    mkdirSync(join(project, '.harness'))
    writeFileSync(join(project, '.gitignore'), 'node_modules/')
    spawnSync('bash', [script, 'owner/reference', 'v1.0.0'], { cwd: project, encoding: 'utf8', env: { PATH: `${gitThatClones()}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: project } })


    const actual = readFileSync(join(project, '.gitignore'), 'utf8')


    assert.equal(actual, 'node_modules/\n.harness/reference/\n')
  })

  it('adopts a reference the requester already cloned from HARNESS_REFERENCE_FROM, without git and without a token', () => {
    const project = mkdtempSync(join(tmpdir(), 'project-'))
    mkdirSync(join(project, '.harness'))
    const copied = join(project, '.scratch', 'reference')
    mkdirSync(join(copied, 'pack'), { recursive: true })
    mkdirSync(join(copied, '.git'))
    writeFileSync(join(copied, 'harness.manifest.yml'), 'stack: pack\n')
    writeFileSync(join(copied, 'pack', 'pack.json'), '{}\n')
    const actual = spawnSync('bash', [script, 'owner/reference', 'v1.0.0'], {
      cwd: project,
      encoding: 'utf8',
      env: { PATH: `${gitThatCannotReachTheReference()}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: project, HARNESS_REFERENCE_FROM: copied },
    })


    assert.equal(actual.status, 0, actual.stderr)
    assert.equal(readFileSync(join(project, '.harness/reference/.harness-ref'), 'utf8'), 'owner/reference@v1.0.0\n')
    assert.equal(readFileSync(join(project, '.harness/reference/FILES'), 'utf8'), 'harness.manifest.yml\npack/pack.json\n')
    assert.equal(existsSync(join(copied, 'harness.manifest.yml')), true)
  })

  it('fails when HARNESS_REFERENCE_FROM names no folder', () => {
    const project = mkdtempSync(join(tmpdir(), 'project-'))
    mkdirSync(join(project, '.harness'))
    const actual = spawnSync('bash', [script, 'owner/reference', 'v1.0.0'], {
      cwd: project,
      encoding: 'utf8',
      env: { PATH: `${gitThatClones()}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: project, HARNESS_REFERENCE_FROM: join(project, 'missing') },
    })


    assert.equal(actual.status, 1)
    assert.equal(existsSync(join(project, '.harness/reference')), false)
  })

  it('passes a token to git in its environment, never in the clone URL where the process list shows it', () => {
    const bin = gitThat(`for last; do :; done; echo "$@" > "$HOME/clone-args"; echo "$GIT_CONFIG_VALUE_0" > "$HOME/clone-header"; ${HARNESS_REFERENCE}`)
    const project = mkdtempSync(join(tmpdir(), 'project-'))
    mkdirSync(join(project, '.harness'))
    spawnSync('bash', [script, 'owner/reference', 'v1.0.0'], {
      cwd: project,
      encoding: 'utf8',
      env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: project, HARNESS_REFERENCE_TOKEN: 'secret-token' },
    })


    const args = readFileSync(join(project, 'clone-args'), 'utf8')
    const header = readFileSync(join(project, 'clone-header'), 'utf8')


    assert.doesNotMatch(args, /secret-token/)
    assert.match(header, new RegExp(Buffer.from('x-access-token:secret-token').toString('base64')))
  })
})
