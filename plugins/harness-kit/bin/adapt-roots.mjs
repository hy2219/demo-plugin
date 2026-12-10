import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseYaml, valueAt, runsAsCli } from './config.mjs'

const CONFIG_FILE = '.harness/config.yml'
export const DEFAULT_ROOTS = { backend: 'backend', frontend: 'frontend', ui: 'ui', e2e: 'e2e' }

const indentOf = (line) => line.search(/\S/)
const unquote = (value) => value.replace(/^(["'])(.*)\1$/, '$2')
const normalised = (value) => unquote(value.replace(/\s+#.*$/, '').trim()).replace(/^\.\//, '').replace(/\/+$/, '')
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const productRootsLines = (configText) => {
  const lines = new Set()
  let inProduct = false
  let rootsIndent = -1
  configText.split('\n').forEach((line, index) => {
    if (!line.trim() || /^\s*#/.test(line)) return
    const indent = indentOf(line)
    if (indent === 0) {
      inProduct = /^product:/.test(line)
      rootsIndent = -1
      return
    }
    if (!inProduct) return
    if (rootsIndent >= 0 && indent <= rootsIndent) rootsIndent = -1
    if (rootsIndent < 0) {
      if (/^\s*roots:\s*(#.*)?$/.test(line)) rootsIndent = indent
      return
    }
    lines.add(index)
  })
  return lines
}

export const readRoots = (configText) => {
  const roots = { ...DEFAULT_ROOTS }
  const configured = valueAt(parseYaml(configText), 'product.roots') ?? {}
  for (const [name, value] of Object.entries(configured)) {
    const root = typeof value === 'string' ? normalised(value) : ''
    if (name in roots && root) roots[name] = root
  }
  return roots
}

export const readCapabilities = (configText) => {
  const ids = valueAt(parseYaml(configText), 'capabilities')
  return Array.isArray(ids) ? ids.map(normalised).filter(Boolean) : []
}

const renamedRoots = (roots) => Object.keys(DEFAULT_ROOTS).filter((name) => roots[name] && roots[name] !== DEFAULT_ROOTS[name])

const rootPattern = (renamed) => {
  const names = renamed.map(escaped).join('|')
  return new RegExp(
    [
      `(?<=^|[\\s\`"'(,[{=!^])(${names})(?=/)`,
      `(?<=\\bcd\\s+["']?)(${names})(?=$|[\\s"'&;|)])`,
      `\\(([\\w.-]+(?:\\|[\\w.-]+)+)\\)(?=/)`,
      `\\{([\\w.-]+(?:,[\\w.-]+)+)\\}(?=/)`,
    ].join('|'),
    'gm',
  )
}

export const adaptRoots = (text, roots) => {
  const renamed = renamedRoots(roots)
  if (renamed.length === 0) return text
  const member = (name) => (renamed.includes(name) ? roots[name] : name)
  return text.replace(rootPattern(renamed), (_, prefix, directory, alternation, braces) => {
    if (prefix ?? directory) return roots[prefix ?? directory]
    if (alternation) return `(${alternation.split('|').map(member).join('|')})`
    return `{${braces.split(',').map(member).join(',')}}`
  })
}

const adaptBareRoots = (line, roots) => {
  const renamed = renamedRoots(roots)
  const names = renamed.map(escaped).join('|')
  const bare = new RegExp(`(?<=(?:[[,]|:|^\\s*-)\\s*["']?)(${names})(?=["']?\\s*(?:[\\],]|#|$))`, 'g')
  return line.replace(bare, (name) => roots[name])
}

export const adaptYaml = (text, roots) => {
  if (renamedRoots(roots).length === 0) return text
  const kept = productRootsLines(text)
  let inPaths = false
  return text
    .split('\n')
    .map((line, index) => {
      if (indentOf(line) === 0) inPaths = /^paths:/.test(line)
      if (kept.has(index)) return line
      return adaptRoots(inPaths && indentOf(line) > 0 ? adaptBareRoots(line, roots) : line, roots)
    })
    .join('\n')
}

export const adaptNode = (node, roots, keys) => {
  if (keys.at(-1) === 'roots' && keys.at(-2) === 'product') return node
  if (typeof node === 'string') {
    return keys.includes('paths') && renamedRoots(roots).includes(node) ? roots[node] : adaptRoots(node, roots)
  }
  if (Array.isArray(node)) return node.map((item) => adaptNode(item, roots, keys))
  if (node && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [adaptRoots(key, roots), adaptNode(value, roots, [...keys, key])]))
  }
  return node
}

export const adaptJson = (text, roots, chosen) => {
  if (renamedRoots(roots).length === 0) return text
  const rules = JSON.parse(text)
  const adaptMarkers = (markers) =>
    Object.fromEntries(Object.entries(markers).map(([id, fragment]) => [id, chosen.includes(id) ? adaptNode(fragment, roots, []) : fragment]))
  const adapted = Object.fromEntries(
    Object.entries(rules).map(([key, value]) => (key === 'capability_markers' ? [key, adaptMarkers(value)] : [adaptRoots(key, roots), adaptNode(value, roots, [key])])),
  )
  return JSON.stringify(adapted) === JSON.stringify(rules) ? text : `${JSON.stringify(adapted, null, 2)}\n`
}

export const adaptFile = (file, text, roots, chosen) => {
  if (file.endsWith('.json')) return adaptJson(text, roots, chosen)
  if (/\.ya?ml$/.test(file)) return adaptYaml(text, roots)
  return adaptRoots(text, roots)
}

const run = (files) => {
  if (!existsSync(CONFIG_FILE)) {
    console.error(`✗ ${CONFIG_FILE} not found; run adapt-roots from the repository root after the install wrote it`)
    return 1
  }
  const configText = readFileSync(CONFIG_FILE, 'utf8')
  const roots = readRoots(configText)
  const chosen = readCapabilities(configText)
  let adapted = 0
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const result = adaptFile(file, text, roots, chosen)
    if (result === text) continue
    writeFileSync(file, result)
    adapted++
  }
  console.log(`✓ adapted ${adapted} file(s) to product.roots (${Object.entries(roots).map(([name, root]) => `${name}=${root}`).join(', ')})`)
  return 0
}

if (runsAsCli(import.meta.url)) process.exit(run(process.argv.slice(2)))
