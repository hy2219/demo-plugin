#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseYaml, readConfig, runsAsCli, valueAt } from './config.mjs'

export const REFERENCE = '.harness/reference'
export const MANIFEST = 'harness.manifest.yml'
export const PRESET = '.harness/presets/harness-slice'

export const REQUIRED_PACK_FILES = {
  '.devcontainer/devcontainer.json': 'every repository is built and run in a Codespace',
  '.harness/toolchain.yml': 'the session hook and bootstrap-tools.sh read the tools it pins',
  '.harness/bin/bootstrap-tools.sh': 'the Codespace and CI install the toolchain with it',
  'scripts/agent-hooks/quick-check.sh': 'the stop hook runs it as the fast check',
}

export const SELF = 'self'
const OWN_CODE = 'capabilities:\n  always:\n    instructions: [code-rules, security]\n  backend:\n    instructions: []\n'

export const followsItself = (root) => {
  try {
    return valueAt(readConfig(root), 'reference.repo') === SELF
  } catch {
    return false
  }
}

export const ownCode = () => ({ problems: [], manifestText: OWN_CODE, manifest: parseYaml(OWN_CODE), stack: '', pack: {} })

export const referenceOf = (root) => (followsItself(root) ? ownCode() : loadReference(join(root, REFERENCE), REFERENCE))

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null)

export const loadReference = (dir, label = dir) => {
  const manifestText = read(join(dir, MANIFEST))
  if (manifestText === null) return { problems: [`${label}/${MANIFEST} is missing; fetch the reference first (fetch-reference.sh <owner/name> [<tag>])`] }
  let manifest
  try {
    manifest = parseYaml(manifestText)
  } catch (error) {
    return { problems: [`${label}/${MANIFEST}: ${error.message}`] }
  }
  const stack = String(manifest.stack ?? '')
  const packFile = `${stack || '<stack>'}/pack.json`
  const packText = stack ? read(join(dir, stack, 'pack.json')) : null
  if (packText === null) return { problems: [`${label}/${packFile} is missing; the manifest's stack names the stack pack (stack: <folder>)`] }
  try {
    return { problems: [], manifestText, manifest, stack, pack: JSON.parse(packText) }
  } catch (error) {
    return { problems: [`${label}/${packFile}: ${error.message}`] }
  }
}

export const referenceProblems = (dir, label = dir) => {
  const reference = loadReference(dir, label)
  if (reference.problems.length) return reference
  const { stack, pack } = reference
  const files = pack.files ?? {}
  const shipped = Object.values(files)
  const problems = [
    ...Object.entries(REQUIRED_PACK_FILES).filter(([path]) => !shipped.includes(path)).map(([path, why]) => `${label}/${stack}/pack.json ships no ${path}; ${why}, so the stack pack must give it one`),
    ...Object.keys(files).filter((from) => !existsSync(join(dir, stack, from))).map((from) => `${stack}/pack.json: files names ${from}, which the stack pack does not have`),
    ...(existsSync(join(dir, PRESET, 'preset.yml')) ? [] : [`${label}/${PRESET}/preset.yml is missing; the reference provides the spec-kit preset`]),
  ]
  return { ...reference, problems }
}

if (runsAsCli(import.meta.url)) {
  const [dir, mode] = process.argv.slice(2)
  const { problems } = dir ? (mode === '--full' ? referenceProblems(dir) : loadReference(dir)) : { problems: ['usage: reference-contract.mjs <reference folder> [--full]   says what a harness reference lacks'] }
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
}
