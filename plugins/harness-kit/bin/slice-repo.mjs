import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configValue } from './config.mjs'
import { globToRegExp } from './code-rules.mjs'
import { SliceError } from './slice-stages.mjs'

const COMPILE_FAILURE = [/compilation (failed|error)/i, /Cannot find module/, /SyntaxError/]

export const readLimits = (root = '.') => {
  const defaults = { review_rounds: 2, drift_restarts: 2, cycle_files: 6, cycle_lines: 300, tasks_per_ac: 2, tasks_per_slice: 10 }
  const limits = configValue(root, 'limits') ?? {}
  for (const key of Object.keys(defaults)) if (/^\d+$/.test(String(limits[key] ?? ''))) defaults[key] = Number(limits[key])
  return defaults
}

export const readConfigValue = (root, key, section = 'commands') => {
  const value = configValue(root, `${section}.${key}`)
  return typeof value === 'string' && value ? value : null
}

export const readFastCheck = (root = '.') => readConfigValue(root, 'fast_check')

const DEFAULT_UI_PATHS = []

const readConfigList = (root, key, section) => {
  const value = configValue(root, `${section}.${key}`)
  return (Array.isArray(value) ? value : []).map((item) => item.replace(/\/$/, '')).filter(Boolean)
}

export const harnessSourceIn = (root) => {
  const sources = readConfigList(root, 'harness_source', 'paths')
  return (path) => sources.some((source) => path === source || path.startsWith(`${source}/`))
}

export const readUiPaths = (root) => {
  const list = readConfigList(root, 'ui', 'paths')
  return list.length ? list : DEFAULT_UI_PATHS
}

export const humanGateGlobs = (gates) => {
  if (gates === null) return []
  if (!Array.isArray(gates) || gates.some((gate) => typeof gate !== 'string' || !gate)) {
    throw new SliceError('human_gates in .harness/config.yml must be a list of path globs, one "- <glob>" per line; fix it so no gated file slips through.')
  }
  return gates
}

export const readHumanGateGlobs = (root) => humanGateGlobs(configValue(root, 'human_gates'))

export const pointSpecKitAt = (dir) => {
  const specify = join(repositoryOf(dir), '.specify')
  if (existsSync(specify)) writeFileSync(join(specify, 'feature.json'), `${JSON.stringify({ feature_directory: `specs/${sliceName(dir)}` })}\n`)
}

export const isGlob = (path) => /[*?{]/.test(path)
export const listedIn = (entries, path) => entries.some((entry) => entry === path || globPattern(entry).test(path))

export const repositoryOf = (dir) => join(dir, '..', '..')

const testOneEntries = (root) => {
  const configured = configValue(root, 'commands.test_one')
  return typeof configured === 'string' ? [['', configured]] : Object.entries(configured ?? {}).filter(([, value]) => typeof value === 'string')
}

const rootOf = (roots, key) => String(roots[key] ?? key).replace(/\/$/, '')
const covers = (path, file) => file.startsWith(`${path}/`)
const changesInto = (template, root) => new RegExp(`(^|&&|;)\\s*cd\\s+${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(&&|;)`).test(template)

const perPackage = (named) => named.length > 0 && named.every(([key]) => key)

const SKIPPED_DIRECTORIES = ['.git', 'node_modules', 'build', 'dist', 'out', 'coverage', '.scratch']

const filesUnder = (root, base = '', skipped = new Set([...SKIPPED_DIRECTORIES, ...(languageOf(root).generated_directories ?? [])])) =>
  readdirSync(join(root, base), { withFileTypes: true }).flatMap((entry) => {
    const path = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) return skipped.has(entry.name) ? [] : filesUnder(root, path, skipped)
    return [path]
  })

export const repositoryFiles = (root) => {
  const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  return listed.status === 0 ? listed.stdout.split('\n').filter(Boolean) : filesUnder(root)
}

const sameNamed = (root, file) => repositoryFiles(root).filter((path) => path.split('/').pop() === file)

export const testFileIn = (root, file) => {
  if (!file || file.includes('/') || existsSync(join(root, file))) return file ?? null
  const matches = sameNamed(root, file)
  return matches.length === 1 ? matches[0] : null
}

export const unresolvedTestFile = (root, file) => {
  if (!perPackage(testOneEntries(root)) || testFileIn(root, file) !== null) return null
  const count = sameNamed(root, file).length
  return `${file} matches ${count ? `${count} files` : 'no file'} in the repository, so the package of commands.test_one that runs it is unknown: write its path from the repository root in tasks.md`
}

export const missingTestOne = (root, file) => {
  const named = testOneEntries(root)
  const path = testFileIn(root, file)
  if (!path?.includes('/') || !perPackage(named)) return null
  const roots = configValue(root, 'product.roots') ?? {}
  if (named.some(([key]) => covers(rootOf(roots, key), path))) return null
  return Object.keys(roots).find((key) => covers(rootOf(roots, key), path)) ?? path.split('/')[0]
}

export const cycleTestCommands = (root, cycle, onlyOwn = false) => {
  const named = testOneEntries(root)
  const roots = configValue(root, 'product.roots') ?? {}
  const file = testFileIn(root, cycle?.file) ?? cycle?.file
  const own = named.filter(([key]) => !key || (file && covers(rootOf(roots, key), file)))
  const chosen = onlyOwn && (own.length || file?.includes('/')) ? own : named
  const inPackage = (key, template) => (key && file && covers(rootOf(roots, key), file) && changesInto(template, rootOf(roots, key)) ? file.slice(rootOf(roots, key).length + 1) : (file ?? ''))
  return cycle?.test ? chosen.map(([key, template]) => template.replaceAll('{test}', cycle.test).replaceAll('{file}', inPackage(key, template))) : []
}

const NOT_PRODUCTION = [/(^|\/)test\//, /^(specs|docs|\.harness)\//, /\.(md|lock)$/, /^e2e\//, /(^|\/)mocks\//]

export const rulesOf = (root) => {
  const path = join(root, '.harness', 'code-rules.json')
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

export const languageOf = (root) => rulesOf(root).language ?? {}

export const compileFailuresIn = (root) => [...COMPILE_FAILURE, ...(languageOf(root).compile_failures ?? []).map((pattern) => new RegExp(pattern, 'i'))]

export const progressLinesIn = (root) => (languageOf(root).progress_lines ?? []).map((pattern) => new RegExp(pattern))

export const notProduction = (language = {}) => [...NOT_PRODUCTION, ...(language.not_production ?? []).map(globPattern)]

const testCodeGlobs = (rules) => [...(rules.test_support ?? []), ...(rules.pyramid?.tests ?? []), ...(rules.pyramid?.e2e ?? [])].map(globPattern)

export const testCodeIn = (root) => {
  const rules = rulesOf(root)
  const testCode = [...notProduction(rules.language), ...testCodeGlobs(rules)]
  return (path) => testCode.some((pattern) => pattern.test(path))
}

export const productionIn = (root) => {
  const isTestCode = testCodeIn(root)
  const productSource = (languageOf(root).product_source ?? []).map(globPattern)
  return (path) => productSource.some((pattern) => pattern.test(path)) && !isTestCode(path)
}

export const scratchOf = (dir) => join(repositoryOf(dir), '.scratch', sliceName(dir))

export const globPattern = globToRegExp

export const git = (root, args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' })

const COMMA_OUTSIDE_BRACES = /,(?![^{}]*\})/

export const headerList = (text, name) => {
  const value = text.match(new RegExp(`^${name}:[ \\t]*(.*)$`, 'm'))?.[1]?.trim() ?? ''
  if (!value || /^none$/i.test(value)) return []
  return value
    .split(COMMA_OUTSIDE_BRACES)
    .map((item) => item.trim().replace(/^`|`$/g, ''))
    .filter(Boolean)
}

export const sliceName = (dir) => dir.split('/').filter(Boolean).pop()

export const fixedPart = (glob) => glob.split(/[*?{[]/)[0]

export const globsOverlap = (left, right) => {
  const a = fixedPart(left)
  const b = fixedPart(right)
  return a.startsWith(b) || b.startsWith(a)
}
