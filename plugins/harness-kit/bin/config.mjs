#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const runsAsCli = (url) => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url))
  } catch {
    return false
  }
}

export const CONFIG_FILE = join('.harness', 'config.yml')

export const CODESPACE_BUILD = ['.devcontainer', '.harness/toolchain.yml', '.harness/bin/bootstrap-tools.sh']

export const BLOCK_SCALAR = /^[|>][-+0-9]*$/
export const unquote = (value) => value.trim().replace(/^(["'])(.*)\1$/, '$2')
const withoutComment = (line) => {
  let quote = null
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at]
    if (quote) quote = char === quote ? null : quote
    else if ((char === '"' || char === "'") && (at === 0 || /[\s[,]/.test(line[at - 1]))) quote = char
    else if (char === '#' && (at === 0 || /\s/.test(line[at - 1]))) return line.slice(0, at).trimEnd()
  }
  return line.trimEnd()
}
const json = (value) => {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}
const flowItems = (body) => {
  const items = []
  let quote = null
  let item = ''
  for (const char of body) {
    if (quote) quote = char === quote ? null : quote
    else if (char === '"' || char === "'") quote = char
    else if (char === ',') {
      items.push(item)
      item = ''
      continue
    }
    item += char
  }
  return [...items, item].map(unquote).filter(Boolean)
}
const scalarOrList = (value) => {
  if (value.startsWith('{')) return json(value) ?? value
  const list = value.match(/^\[(.*)\]$/)
  if (!list) return unquote(value)
  const parsed = json(value)
  return Array.isArray(parsed) && parsed.some((item) => typeof item !== 'string') ? parsed : flowItems(list[1])
}

const significantLines = (text) =>
  text
    .split('\n')
    .map((raw, index) => ({ raw, number: index + 1, line: withoutComment(raw) }))
    .filter(({ line }) => line.trim())
    .filter(({ line, number }) => !(number === 1 && line.trim() === '---'))
    .map(({ raw, number, line }) => {
      if (/^\s*\t/.test(line)) throw new Error(`line ${number}: indent with spaces, never tabs`)
      return { raw, number, line, indent: line.search(/\S/) }
    })

export const parseYaml = (text) => {
  const lines = significantLines(text)
  let at = 0
  const blockText = (indent) => {
    const body = []
    while (at < lines.length && lines[at].indent > indent) body.push(lines[at++].raw.trim())
    return body.join('\n')
  }
  const continuation = (indent) => {
    let text = ''
    while (at < lines.length && lines[at].indent > indent && !/^\s*- /.test(lines[at].line) && !/^\s*[^:\s][^:]*?:(\s|$)/.test(lines[at].line)) text += ` ${lines[at++].line.trim()}`
    return text
  }
  const node = (indent) => {
    if (at >= lines.length || lines[at].indent < indent) return null
    if (/^\s*- /.test(lines[at].line) || /^\s*-$/.test(lines[at].line)) return list(lines[at].indent)
    return map(lines[at].indent)
  }
  const list = (indent) => {
    const items = []
    while (at < lines.length && lines[at].indent === indent && /^\s*-( |$)/.test(lines[at].line)) {
      const value = lines[at].line.replace(/^\s*-\s?/, '')
      at += 1
      if (BLOCK_SCALAR.test(value)) items.push(blockText(indent))
      else if (/^[\w.-]+:(\s|$)/.test(value)) {
        const [key, rest = ''] = value.split(/:\s*(.*)/)
        const first = BLOCK_SCALAR.test(rest) ? blockText(indent + 2) : rest ? scalarOrList(rest) : node(indent + 1)
        const item = { [unquote(key)]: first }
        const more = at < lines.length && lines[at].indent > indent && !/^\s*- /.test(lines[at].line) ? map(lines[at].indent) : {}
        items.push({ ...item, ...more })
      } else items.push(scalarOrList(value))
    }
    return items
  }
  const map = (indent) => {
    const result = {}
    while (at < lines.length && lines[at].indent === indent && !/^\s*- /.test(lines[at].line)) {
      const pair = lines[at].line.match(/^\s*([^:\s][^:]*?):(?:\s+(.*))?$/)
      if (!pair) throw new Error(`line ${lines[at].number}: expected "key: value", found "${lines[at].line.trim()}"`)
      at += 1
      const [, quoted, value = ''] = pair
      const key = unquote(quoted)
      if (BLOCK_SCALAR.test(value)) result[key] = blockText(indent)
      else if (value) result[key] = scalarOrList(value + continuation(indent))
      else result[key] = node(indent + 1) ?? (at < lines.length && lines[at].indent === indent && /^\s*- /.test(lines[at].line) ? list(indent) : null)
    }
    return result
  }
  const data = node(0) ?? {}
  if (at < lines.length) throw new Error(`line ${lines[at].number}: its indentation does not fit the lines above it`)
  return data
}

export const readConfig = (root = '.') => {
  const path = join(root, CONFIG_FILE)
  if (!existsSync(path)) return {}
  try {
    return parseYaml(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`${path}: ${error.message}`)
  }
}

export const valueAt = (data, dotted) =>
  dotted.split('.').reduce((node, key) => (node && typeof node === 'object' && !Array.isArray(node) ? (node[key] ?? null) : null), data)

export const configValue = (root, dotted) => valueAt(readConfig(root), dotted)

export const yamlEntries = (text) => {
  const entries = []
  const walk = (node, path) => {
    for (const [key, value] of Object.entries(node)) {
      const here = path ? `${path}.${key}` : key
      if (Array.isArray(value)) {
        for (const member of value) if (typeof member === 'string') entries.push({ path: here, value: member })
      } else if (value && typeof value === 'object') walk(value, here)
      else if (value !== null) entries.push({ path, value: key })
    }
  }
  const data = parseYaml(text)
  if (data && typeof data === 'object' && !Array.isArray(data)) walk(data, '')
  return entries
}

const pad = (indent) => ' '.repeat(Math.max(indent, 0))
const isMap = (node) => node !== null && typeof node === 'object' && !Array.isArray(node)

export const yamlScalar = (value) => {
  const text = String(value)
  const plain =
    /^[^\s\-?:,[\]{}#&*!|>'"%@`]/.test(text) && !/:(\s|$)|\s#|\s$/.test(text) && !/^(true|false|null|yes|no|on|off|~|[-+.\d][\d._eE+-]*)$/i.test(text)
  if (plain) return text
  return text.includes("'") ? JSON.stringify(text) : `'${text}'`
}
const flowScalar = (value) => (/^[\w./-]+$/.test(String(value)) ? String(value) : JSON.stringify(String(value)))

const yamlEntry = (key, value, indent) => {
  const head = `${pad(indent)}${/^[\w.-]+$/.test(key) ? key : yamlScalar(key)}:`
  if (Array.isArray(value)) return value.length ? [head, ...yamlBlock(value, indent + 2)] : [`${head} []`]
  if (isMap(value)) return Object.keys(value).length ? [head, ...yamlBlock(value, indent + 2)] : [`${head} {}`]
  if (typeof value === 'string' && value.includes('\n')) return [`${head} |`, ...value.split('\n').map((line) => `${pad(indent + 2)}${line}`)]
  return [`${head} ${yamlScalar(value)}`]
}

export const yamlBlock = (value, indent = 0) => {
  if (!Array.isArray(value)) return Object.entries(value).flatMap(([key, member]) => yamlEntry(key, member, indent))
  return value.flatMap((item) => {
    if (!isMap(item)) return [`${pad(indent)}- ${yamlScalar(item)}`]
    const [first, ...rest] = yamlBlock(item, indent + 2)
    return [`${pad(indent)}- ${first.trimStart()}`, ...rest]
  })
}

const lineIndent = (line) => line.search(/\S/)
const isContent = (line) => withoutComment(line).trim() !== ''
const isItem = (line) => /^\s*-( |$)/.test(line)
const escapedKey = (key) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const keyPattern = (key) => new RegExp(`^(\\s*(["']?)${escapedKey(key)}\\2:)(?:\\s+(.*))?$`)

const blockEnd = (lines, start) => {
  const indent = lineIndent(lines[start])
  let end = start + 1
  for (let at = start + 1; at < lines.length; at += 1) {
    if (!isContent(lines[at])) continue
    const own = lineIndent(lines[at])
    if (own < indent || (own === indent && !isItem(lines[at]))) break
    end = at + 1
  }
  return end
}

const childIndent = (lines, block) => {
  for (let at = block.line + 1; at < block.end; at += 1) if (isContent(lines[at])) return lineIndent(lines[at])
  return block.indent + 2
}

const locate = (lines, keys) => {
  let block = { line: -1, indent: -2, end: lines.length }
  for (const [depth, key] of keys.entries()) {
    const indent = childIndent(lines, block)
    const line = lines.findIndex((text, at) => at > block.line && at < block.end && isContent(text) && lineIndent(text) === indent && keyPattern(key).test(withoutComment(text)))
    if (line < 0) return { parent: block, depth }
    block = { line, indent, end: blockEnd(lines, line) }
  }
  return { node: block }
}

const headOf = (line) => {
  const bare = withoutComment(line)
  const [, key, , inline = ''] = bare.match(/^(\s*(["']?)[^:]*?\2:)(?:\s+(.*))?$/) ?? [null, bare, null, '']
  return { key, inline: inline.trim(), comment: line.slice(bare.length) }
}

const insertionPoint = (lines, parent) => {
  if (parent.line >= 0) return parent.end
  let end = lines.length
  while (end > 0 && !lines[end - 1].trim()) end -= 1
  return end
}

export const yamlSet = (text, keys, value) => {
  const lines = text.split('\n')
  const found = locate(lines, keys)
  if (found.node) {
    const { line, indent, end } = found.node
    const head = headOf(lines[line])
    if (isMap(value) || Array.isArray(value)) lines.splice(line, end - line, ...yamlEntry(keys.at(-1), value, indent))
    else lines[line] = `${head.key} ${yamlScalar(value)}${head.comment}`
    return lines.join('\n')
  }
  const { parent, depth } = found
  if (parent.line >= 0) {
    const head = headOf(lines[parent.line])
    if (head.inline && head.inline !== '{}') throw new Error(`${keys.slice(0, depth).join('.')} holds an inline value (${head.inline}); write it as a block`)
    if (head.inline) lines[parent.line] = `${head.key}${head.comment}`
  }
  const subtree = keys.slice(depth + 1).reduceRight((inner, key) => ({ [key]: inner }), value)
  lines.splice(insertionPoint(lines, parent), 0, ...yamlEntry(keys[depth], subtree, childIndent(lines, parent)))
  return lines.join('\n')
}

export const yamlAppend = (text, keys, members) => {
  const lines = text.split('\n')
  const found = locate(lines, keys)
  if (!found.node) return yamlSet(text, keys, members)
  const { line, indent, end } = found.node
  const head = headOf(lines[line])
  if (head.inline) {
    const existing = scalarOrList(head.inline)
    if (!Array.isArray(existing)) throw new Error(`${keys.join('.')} is not a list (${head.inline})`)
    lines[line] = `${head.key} [${[...existing, ...members].map(flowScalar).join(', ')}]${head.comment}`
    return lines.join('\n')
  }
  const itemIndent = end > line + 1 ? childIndent(lines, found.node) : indent + 2
  lines.splice(end, 0, ...yamlBlock(members, itemIndent))
  return lines.join('\n')
}

if (runsAsCli(import.meta.url)) {
  const [dotted, file] = process.argv.slice(2)
  if (!dotted) {
    console.error('usage: config.mjs <dotted.key> [file]   prints the value in .harness/config.yml (or file), a list one member per line; nothing when it is missing')
    process.exitCode = 2
  } else {
    const data = file ? (existsSync(file) ? parseYaml(readFileSync(file, 'utf8')) : {}) : readConfig('.')
    const value = valueAt(data, dotted)
    if (Array.isArray(value)) console.log(value.join('\n'))
    else if (value !== null && value !== undefined) console.log(typeof value === 'string' ? value : JSON.stringify(value))
  }
}
