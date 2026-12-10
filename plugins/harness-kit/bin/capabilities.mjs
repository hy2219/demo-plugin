#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { adaptFile, adaptNode, adaptRoots, readCapabilities, readRoots } from './adapt-roots.mjs'
import { capabilityMarkers, parseManifestCapabilities } from './code-rules.mjs'
import { CONFIG_FILE, parseYaml, yamlAppend, yamlBlock, yamlSet, runsAsCli } from './config.mjs'
import { referenceOf } from './reference-contract.mjs'

const RULES_FILE = join('.harness', 'code-rules.json')
const ENV_FILE = '.env.template'
const SETUP_FILE = join('.github', 'workflows', 'copilot-setup-steps.yml')
const ADAPTED_FOLDERS = [
  [join('.github', 'instructions'), '.instructions.md'],
  [join('.github', 'agents'), '.agent.md'],
]

const shapeOf = (node) => (Array.isArray(node) ? 'list' : node !== null && typeof node === 'object' ? 'map' : 'scalar')
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const unset = (value) => value === undefined || value === null || value === ''
const asStrings = (node) => (Array.isArray(node) ? node.map(asStrings) : shapeOf(node) === 'map' ? Object.fromEntries(Object.entries(node).map(([key, value]) => [key, asStrings(value)])) : String(node))

const mergeNode = (current, next, path, owner, state) => {
  const shape = shapeOf(next)
  if (!unset(current) && shapeOf(current) !== shape) {
    state.problems.push(`${path}: ${state.owners.get(path) ?? state.file} holds a ${shapeOf(current)}, ${owner} a ${shape}`)
    return current
  }
  if (shape === 'map') return Object.entries(next).reduce((result, [key, value]) => ({ ...result, [key]: mergeNode(result[key], value, `${path}.${key}`, owner, state) }), { ...(current ?? {}) })
  if (shape === 'list') return [...(current ?? []), ...next.filter((member, at) => !(current ?? []).some((have) => same(have, member)) && next.findIndex((other) => same(other, member)) === at)]
  if (unset(current)) {
    state.owners.set(path, owner)
    return next
  }
  if (current === next || state.keeps(path)) return current
  state.problems.push(`${path}: ${state.owners.get(path) ?? state.file} sets ${JSON.stringify(current)}, ${owner} sets ${JSON.stringify(next)}; a scalar has one owner, resolve it with the requester`)
  return current
}

export const mergeFragments = (document, fragments, { file, keeps = () => false } = {}) => {
  const state = { owners: new Map(), problems: [], file, keeps }
  const merged = fragments.reduce((result, { owner, value }) => (value ? mergeNode(result, value, '', owner, state) : result), document)
  return { merged, problems: state.problems.map((problem) => `${file}: ${problem.replace(/^\./, '')}`) }
}

const yamlEdits = (text, current, merged, keys = []) =>
  Object.entries(merged).reduce((result, [key, value]) => {
    const have = current?.[key]
    const path = [...keys, key]
    if (shapeOf(value) === 'map' && shapeOf(have) === 'map') return yamlEdits(result, have, value, path)
    if (shapeOf(value) === 'list' && shapeOf(have) === 'list') {
      const missing = value.filter((member) => !have.some((other) => same(other, member)))
      return missing.length ? yamlAppend(result, path, missing) : result
    }
    return same(have, value) ? result : yamlSet(result, path, value)
  }, text)

const guardedStep = (step, owner) => {
  if (typeof step === 'string' || !step?.if) throw new Error(`${owner}: setup step "${typeof step === 'string' ? step : stepKey(step)}" has no if:; give it if: hashFiles('<a file it needs>') != '' in the manifest`)
  return step
}

const stepKey = (step) => String(step.run ?? step.uses ?? JSON.stringify(step)).trim()

const presentSteps = (setupText) =>
  Object.values(parseYaml(setupText).jobs ?? {})
    .flatMap((job) => (Array.isArray(job?.steps) ? job.steps : []))
    .filter((step) => step && typeof step === 'object')
    .map(stepKey)

const withSteps = (setupText, steps) => {
  const present = presentSteps(setupText)
  const missing = steps.filter((step, at) => !present.includes(stepKey(step)) && steps.findIndex((other) => stepKey(other) === stepKey(step)) === at)
  if (missing.length === 0) return setupText
  const indent = setupText.match(/^\s*steps:\s*\n(?:\s*#.*\n|\s*\n)*( *)- /m)?.[1].length ?? 6
  return `${setupText.replace(/\n*$/, '\n')}${missing.map((step) => `${yamlBlock([step], indent).join('\n')}\n`).join('')}`
}

const withEnv = (envText, keys) => {
  const present = envText.split('\n').map((line) => line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=/)?.[1])
  const missing = [...new Set(keys)].filter((key) => !key.includes('*') && !present.includes(key))
  return missing.length ? `${envText.replace(/\n*$/, envText.trim() ? '\n' : '')}${missing.map((key) => `${key}=\n`).join('')}` : envText
}

const read = (root, file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : null)

export const applyCapabilities = (root, ids) => {
  const reference = referenceOf(root)
  if (reference.problems.length) return reference
  const { manifestText, pack } = reference
  const capabilities = parseManifestCapabilities(manifestText)
  const known = Object.keys(capabilities)
  const unknown = ids.filter((id) => !known.includes(id))
  if (unknown.length) return { problems: [`unknown capability ${unknown.join(', ')} (the manifest has: ${known.join(', ')})`] }
  const sources = { config: read(root, CONFIG_FILE), rules: read(root, RULES_FILE), setup: read(root, SETUP_FILE) }
  const absent = Object.entries({ [CONFIG_FILE]: sources.config, [RULES_FILE]: sources.rules, [SETUP_FILE]: sources.setup }).filter(([, text]) => text === null)
  if (absent.length) return { problems: absent.map(([file]) => `${file} is missing; copy it from the plugin's templates first (skill harness-start)`) }

  const config = parseYaml(sources.config)
  const listed = Array.isArray(config.capabilities) ? config.capabilities : []
  const unknownListed = listed.filter((id) => !known.includes(id))
  if (unknownListed.length) return { problems: [`${CONFIG_FILE} lists unknown capability ${unknownListed.join(', ')}`] }
  const chosen = known.filter((id) => listed.includes(id) || ids.includes(id))
  const roots = readRoots(sources.config)
  const fragments = [{ owner: 'the stack pack', value: pack }, ...chosen.map((id) => ({ owner: `capability ${id}`, value: capabilities[id] }))]
  const adapted = (kind) => fragments.map(({ owner, value }) => ({ owner, value: value[kind] === undefined ? undefined : adaptNode(value[kind], roots, []) }))

  const configMerge = mergeFragments(config, adapted('config').map(({ owner, value }) => ({ owner, value: value && asStrings(value) })), {
    file: CONFIG_FILE,
    keeps: (path) => path.startsWith('.product.'),
  })
  const rules = JSON.parse(sources.rules)
  const rulesMerge = mergeFragments({ ...rules, capability_markers: capabilityMarkers(manifestText) }, adapted('code_rules'), { file: RULES_FILE })
  let steps
  try {
    steps = fragments.flatMap(({ owner, value }) => (value.setup_steps ?? []).map((step) => adaptNode(guardedStep(step, owner), roots, [])))
  } catch (error) {
    return { problems: [error.message] }
  }
  const problems = [...configMerge.problems, ...rulesMerge.problems]
  if (problems.length) return { problems }

  const missingIds = chosen.filter((id) => !listed.includes(id))
  const configText = yamlEdits(missingIds.length ? yamlAppend(sources.config, ['capabilities'], missingIds) : sources.config, config, configMerge.merged)
  const envKeys = fragments.flatMap(({ value }) => value.env ?? [])
  const written = {
    [CONFIG_FILE]: configText,
    [RULES_FILE]: same(rulesMerge.merged, rules) ? sources.rules : `${JSON.stringify(rulesMerge.merged, null, 2)}\n`,
    [SETUP_FILE]: withSteps(sources.setup, steps),
    [ENV_FILE]: withEnv(read(root, ENV_FILE) ?? '', envKeys),
  }
  for (const [folder, suffix] of ADAPTED_FOLDERS) {
    if (!existsSync(join(root, folder))) continue
    for (const name of readdirSync(join(root, folder)).filter((entry) => entry.endsWith(suffix))) written[join(folder, name)] = read(root, join(folder, name))
  }
  const finalRoots = readRoots(configText)
  const finalChosen = readCapabilities(configText)
  const files = []
  for (const [file, text] of Object.entries(written)) {
    const result = file === ENV_FILE ? text : adaptFile(file, text, finalRoots, finalChosen)
    if (result === (read(root, file) ?? '')) continue
    writeFileSync(join(root, file), result)
    files.push(file)
  }
  const notes = [...new Set(envKeys.filter((key) => key.includes('*')))].map(
    (key) => `${ENV_FILE}: add ${key} once per named system, with * replaced by its name (printf '%s=\\n' KEY >> ${ENV_FILE})`,
  )
  return { files, problems: [], notes, chosen }
}

const USAGE = 'usage: capabilities.mjs apply <id>...   merges the stack pack and each capability in .harness/config.yml or named here into config.yml, code-rules.json, .env.template and copilot-setup-steps.yml, then adapts the package roots'

if (runsAsCli(import.meta.url)) {
  const [command, ...ids] = process.argv.slice(2)
  if (command !== 'apply') {
    console.error(USAGE)
    process.exit(2)
  }
  const { files = [], problems, notes = [], chosen = [] } = applyCapabilities('.', ids)
  if (problems.length) {
    console.error(`✗ nothing written:\n  ${problems.join('\n  ')}`)
    process.exit(1)
  }
  console.log(`✓ capabilities [${chosen.join(', ')}]: ${files.length ? files.join(', ') : 'nothing to change'}`)
  for (const note of notes) console.log(`  ${note}`)
}
