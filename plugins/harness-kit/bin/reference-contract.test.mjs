import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadReference, PRESET, referenceProblems, REQUIRED_PACK_FILES } from './reference-contract.mjs'

const CLI = join(dirname(fileURLToPath(import.meta.url)), 'reference-contract.mjs')

const write = (root, path, text = '') => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}

const reference = ({ files = Object.fromEntries(Object.keys(REQUIRED_PACK_FILES).map((path, index) => [`file-${index}`, path])), manifest = 'stack: stack\n', pack, preset = true } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'reference-contract-'))
  if (manifest !== null) write(root, 'harness.manifest.yml', manifest)
  if (pack !== null) write(root, 'stack/pack.json', pack ?? JSON.stringify({ files }))
  for (const from of Object.keys(files)) write(root, join('stack', from))
  if (preset) write(root, join(PRESET, 'preset.yml'))
  return root
}

describe('reference-contract: what a harness reference must give', () => {
  it('accepts a reference with a manifest, a stack pack that ships every required file, and the preset', () => {
    const root = reference()

    const actual = referenceProblems(root, 'ref')

    assert.deepEqual(actual.problems, [])
    assert.equal(actual.stack, 'stack')
    rmSync(root, { recursive: true })
  })

  it('says the manifest is missing', () => {
    const root = reference({ manifest: null })

    const actual = loadReference(root, 'ref')

    assert.match(actual.problems[0], /ref\/harness\.manifest\.yml is missing/)
    rmSync(root, { recursive: true })
  })

  it('says the stack pack is missing when the manifest names no stack or the pack is not there', () => {
    const noStack = reference({ manifest: 'name: x\n' })
    const noPack = reference({ pack: null })

    assert.match(loadReference(noStack, 'ref').problems[0], /ref\/<stack>\/pack\.json is missing/)
    assert.match(loadReference(noPack, 'ref').problems[0], /ref\/stack\/pack\.json is missing/)
    rmSync(noStack, { recursive: true })
    rmSync(noPack, { recursive: true })
  })

  it('reports a pack that is not JSON instead of throwing', () => {
    const root = reference({ pack: '{' })

    const actual = loadReference(root, 'ref')

    assert.match(actual.problems[0], /^ref\/stack\/pack\.json: /)
    rmSync(root, { recursive: true })
  })

  for (const [path, why] of Object.entries(REQUIRED_PACK_FILES)) {
    it(`names ${path} when the pack does not ship it, with the reason`, () => {
      const files = Object.fromEntries(Object.keys(REQUIRED_PACK_FILES).filter((required) => required !== path).map((required, index) => [`file-${index}`, required]))
      const root = reference({ files })

      const actual = referenceProblems(root, 'ref')

      assert.deepEqual(actual.problems, [`ref/stack/pack.json ships no ${path}; ${why}, so the stack pack must give it one`])
      rmSync(root, { recursive: true })
    })
  }

  it('names a pack source the stack folder does not have, and a missing preset', () => {
    const root = reference({ preset: false })
    rmSync(join(root, 'stack', 'file-0'))

    const actual = referenceProblems(root, 'ref')

    assert.deepEqual(actual.problems, ['stack/pack.json: files names file-0, which the stack pack does not have', `ref/${PRESET}/preset.yml is missing; the reference provides the spec-kit preset`])
    rmSync(root, { recursive: true })
  })

  it('as a command checks only manifest and pack, and everything with --full', () => {
    const root = reference({ preset: false })

    const light = spawnSync('node', [CLI, root], { encoding: 'utf8' })
    const full = spawnSync('node', [CLI, root, '--full'], { encoding: 'utf8' })
    const none = spawnSync('node', [CLI], { encoding: 'utf8' })

    assert.equal(light.status, 0)
    assert.equal(full.status, 1)
    assert.match(full.stderr, /preset\.yml is missing/)
    assert.equal(none.status, 1)
    assert.match(none.stderr, /usage: reference-contract\.mjs/)
    rmSync(root, { recursive: true })
  })
})
