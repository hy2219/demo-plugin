#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'

import { BLOCK_SCALAR, CONFIG_FILE, parseYaml, unquote, yamlEntries, runsAsCli } from './config.mjs'

export { CONFIG_FILE, yamlEntries }
export const RULES_FILE = join('.harness', 'code-rules.json')
export const ENV_FILE = '.env.template'
export const SETUP_FILE = join('.github', 'workflows', 'copilot-setup-steps.yml')
export const FRAGMENT_KINDS = ['env', 'setup_steps', 'config', 'code_rules']
export const INTERVIEW_KEYS = ['ask', 'default', 'skeleton']

export const COMMENT_STYLES = ['slash', 'slash-regex', 'hash', 'none']
const DEFAULT_COMMENT_SYNTAX = { '.sh': 'hash', '.bash': 'hash' }
const DOCUMENT_EXTENSIONS = ['.md', '.yml', '.yaml', '.json', '.txt']
const REGEX_CAN_START_AFTER = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^'])

export const DEFAULT_ALLOWED_COMMENTS = ['^#!', '^# shellcheck disable=\\S+ # \\S.*']

export const commentSyntax = (rules = {}) => ({ ...DEFAULT_COMMENT_SYNTAX, ...(rules.language?.comment_syntax ?? {}) })

const styleOf = (rules, path) => commentSyntax(rules)[extname(path)]

export const globToRegExp = (glob) => {
  let pattern = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]
    if (char === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/'
      pattern += slash ? '(?:.*/)?' : '.*'
      i += slash ? 2 : 1
    } else if (char === '*') pattern += '[^/]*'
    else if (char === '?') pattern += '[^/]'
    else if (char === '{') pattern += '(?:'
    else if (char === '}') pattern += ')'
    else if (char === ',' && pattern.lastIndexOf('(?:') > pattern.lastIndexOf(')')) pattern += '|'
    else pattern += char.replace(/[.+^$()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${pattern}$`)
}

export const matcher = (globs = []) => {
  const include = globs.filter((glob) => !glob.startsWith('!')).map(globToRegExp)
  const exclude = globs.filter((glob) => glob.startsWith('!')).map((glob) => globToRegExp(glob.slice(1)))
  return (path) => include.some((re) => re.test(path)) && !exclude.some((re) => re.test(path))
}

const previousSignificant = (text, index) => {
  for (let i = index - 1; i >= 0; i--) {
    if (text[i] === '\n') return ''
    if (!/\s/.test(text[i])) return text[i]
  }
  return ''
}

const skipRegexLiteral = (text, start) => {
  let inClass = false
  for (let i = start + 1; i < text.length; i++) {
    const char = text[i]
    if (char === '\n') return start
    if (char === '\\') i++
    else if (char === '[') inClass = true
    else if (char === ']') inClass = false
    else if (char === '/' && !inClass) return i
  }
  return start
}

const slashComments = (text, style) => {
  const found = []
  let line = 1
  let i = 0
  const record = (startLine, body) => found.push({ line: startLine, text: body })
  while (i < text.length) {
    const char = text[i]
    const next = text[i + 1]
    if (char === '\n') {
      line++
      i++
    } else if (char === '/' && next === '/') {
      const end = text.indexOf('\n', i)
      record(line, text.slice(i, end === -1 ? text.length : end).trim())
      i = end === -1 ? text.length : end
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      const stop = end === -1 ? text.length : end + 2
      record(line, text.slice(i, stop).trim())
      line += (text.slice(i, stop).match(/\n/g) ?? []).length
      i = stop
    } else if (char === '/' && style === 'slash-regex' && REGEX_CAN_START_AFTER.has(previousSignificant(text, i))) {
      i = skipRegexLiteral(text, i) + 1
    } else if (text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3)
      const stop = end === -1 ? text.length : end + 3
      line += (text.slice(i, stop).match(/\n/g) ?? []).length
      i = stop
    } else if (char === '`') {
      let j = i + 1
      while (j < text.length && text[j] !== '`') {
        if (text[j] === '\\') j++
        else if (text[j] === '\n') line++
        j++
      }
      i = j + 1
    } else if (char === '"' || char === "'") {
      let j = i + 1
      while (j < text.length && text[j] !== char && text[j] !== '\n') {
        if (text[j] === '\\') j++
        j++
      }
      i = text[j] === char ? j + 1 : j
    } else i++
  }
  return found
}

const hashComments = (text) => {
  const found = []
  text.split('\n').forEach((content, index) => {
    let quote = null
    for (let i = 0; i < content.length; i++) {
      const char = content[i]
      if (quote) {
        if (char === '\\') i++
        else if (char === quote) quote = null
      } else if (char === '"' || char === "'") quote = char
      else if (char === '#' && (i === 0 || /\s/.test(content[i - 1]))) {
        found.push({ line: index + 1, text: content.slice(i).trim() })
        break
      }
    }
  })
  return found
}

export const commentsIn = (path, text, rules = {}) => {
  const style = styleOf(rules, path)
  if (style === 'hash') return hashComments(text)
  if (style === 'slash' || style === 'slash-regex') return slashComments(text, style)
  return []
}

const unknownCommentSyntax = (rules, paths) => {
  const syntax = commentSyntax(rules)
  const firstByExtension = new Map()
  for (const path of paths) {
    const extension = extname(path)
    if (extension && !syntax[extension] && !firstByExtension.has(extension)) firstByExtension.set(extension, path)
  }
  return [...firstByExtension].map(
    ([extension, path]) =>
      `${RULES_FILE}: language.comment_syntax has no entry for "${extension}" (${path}), so comments in those files go unchecked. Add it from the stack pack as one of ${COMMENT_STYLES.join(', ')}.`,
  )
}

const allowedComment = (rules) => {
  const allowed = [...DEFAULT_ALLOWED_COMMENTS, ...(rules.no_comments?.allow ?? [])].map((source) => new RegExp(source))
  return (comment) => allowed.some((re) => re.test(comment.text))
}

const isLegacy = (rules) => {
  const legacy = new Set(rules.legacy ?? [])
  return (path) => legacy.has(path)
}

export const checkLegacy = (rules, files) => {
  const present = new Set(files)
  return (rules.legacy ?? [])
    .filter((path) => !present.has(path))
    .map((path) => `${RULES_FILE}: legacy entry ${path} no longer exists. Remove it; the legacy list only shrinks.`)
}

export const checkComments = (rules, files, read) => {
  const paths = rules.no_comments?.paths
  const inScope = matcher(paths?.length ? paths : rules.implementation)
  const isAllowed = allowedComment(rules)
  const legacy = isLegacy(rules)
  const scoped = files.filter((path) => inScope(path) && !legacy(path))
  return [
    ...unknownCommentSyntax(rules, scoped),
    ...scoped.flatMap((path) =>
    commentsIn(path, read(path), rules)
      .filter((comment) => !isAllowed(comment))
      .map(
        (comment) =>
          `${path}:${comment.line}: comment in implementation code. Rename so the code says it, or state the reason as a test name. (${comment.text.slice(0, 60)})`,
      ),
    ),
  ]
}

const normalize = (path) => {
  const parts = []
  for (const part of path.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }
  return parts.join('/')
}

const packageImports = (rules, files, read, isTestSupport) =>
  (rules.language?.packages ?? []).map((language) => {
    const declares = new RegExp(language.declaration, 'm')
    const supportPackages = files
      .filter((path) => globToRegExp(language.files).test(path) && isTestSupport(path))
      .map((path) => read(path).match(declares)?.[1])
      .filter(Boolean)
    return (text) => [...text.matchAll(new RegExp(language.import, 'gm'))].map((match) => match[1]).filter((name) => supportPackages.some((pkg) => name.startsWith(`${pkg}.`)))
  })

const relativeImports = (rules, isTestSupport) =>
  (rules.language?.relative_imports ?? []).map((language) => (text, from) =>
    [...text.matchAll(new RegExp(language.pattern, 'g'))]
      .map((match) => match[1])
      .filter((specifier) => {
        const resolved = normalize(`${from.split('/').slice(0, -1).join('/')}/${specifier}`)
        return (language.suffixes ?? ['']).map((suffix) => `${resolved}${suffix}`).some(isTestSupport)
      }),
  )

const importsOfTestSupport = (rules, files, read) => {
  const isTestSupport = matcher(rules.test_support)
  const finders = [...packageImports(rules, files, read, isTestSupport), ...relativeImports(rules, isTestSupport)]
  const isImplementation = matcher(rules.implementation)
  const problems = []
  for (const path of files.filter((file) => isImplementation(file) && !isTestSupport(file))) {
    const text = read(path)
    for (const name of finders.flatMap((find) => find(text, path))) {
      problems.push(`${path}: imports test support (${name}). Production code never depends on test helpers.`)
    }
  }
  return problems
}

const modulesOnlyTestsUse = (rules, files, read) => {
  const modules = rules.language?.modules
  if (!modules) return []
  const settings = files.find((path) => path === modules.settings || path.endsWith(`/${modules.settings}`))
  if (!settings) return []
  const root = settings.split('/').slice(0, -1).join('/')
  const testConfiguration = new RegExp(modules.test_configuration)
  const usage = new Map()
  for (const path of files.filter((file) => file === modules.build || file.endsWith(`/${modules.build}`))) {
    for (const [, configuration, project] of read(path).matchAll(new RegExp(modules.dependency, 'gm'))) {
      const seen = usage.get(project) ?? { test: false, production: false }
      if (testConfiguration.test(configuration)) seen.test = true
      else seen.production = true
      usage.set(project, seen)
    }
  }
  const isTestSupport = matcher(rules.test_support)
  const problems = []
  for (const [project, seen] of usage) {
    if (!seen.test || seen.production) continue
    const directory = [root, ...project.split(modules.separator ?? '/')].filter(Boolean).join('/')
    if (isTestSupport(`${directory}/${modules.build}`)) continue
    problems.push(`${directory}: only tests depend on this module. Add "${directory}/**" to test_support in ${RULES_FILE}.`)
  }
  return problems.sort()
}

export const checkTestSupport = (rules, files, read) => [...importsOfTestSupport(rules, files, read), ...modulesOnlyTestsUse(rules, files, read)]

export const DEFAULT_KEPT_UNUSED = [
  String.raw`@Suppress(Warnings)?\([^)]*\b(unused|UNUSED_\w+|dead_code)\b`,
  String.raw`[\w@-]*(ignore|disable|expect-error)[\w-]*\s.*\b(noUnused\w*|no-unused[\w-]*|unused)\b`,
  String.raw`#\[allow\((unused\w*|dead_code)\)\]`,
  String.raw`#\s*noqa:\s*F(401|811|841)\b`,
  String.raw`@(Disabled|Ignore)\b`,
  String.raw`\b(it|test|describe)\.(skip|todo)\(`,
  String.raw`\bx(it|describe|test)\(`,
  String.raw`@pytest\.mark\.skip\b`,
]

const UNUSED_ADVICE = 'Code and tests nothing uses are deleted, never kept:'

const keptUnused = (rules, files, read) => {
  const markers = (rules.language?.kept_unused ?? DEFAULT_KEPT_UNUSED).map((pattern) => new RegExp(pattern))
  const isSource = productSource(rules)
  return files.filter(isSource).flatMap((path) =>
    read(path)
      .split('\n')
      .flatMap((line, index) => (markers.some((marker) => marker.test(line)) ? [`${path}:${index + 1}: ${UNUSED_ADVICE} delete what this line keeps (a switched-off test, an unused name), or use it. (${line.trim().slice(0, 60)})`] : [])),
  )
}

const TEXT_LIMIT = 512 * 1024

const unusedTestSupport = (rules, files, read) => {
  const isSource = productSource(rules)
  const helpers = files.filter((path) => isSource(path) && matcher(rules.test_support)(path))
  if (helpers.length === 0) return []
  const texts = new Map(
    files.flatMap((path) => {
      try {
        const text = read(path)
        return text.length <= TEXT_LIMIT ? [[path, text]] : []
      } catch {
        return []
      }
    }),
  )
  const nameOf = (path) => path.split('/').pop().split('.')[0]
  return helpers
    .filter((path) => {
      const named = new RegExp(`(^|[^\\w])${nameOf(path).replace(/[^\w-]/g, '\\$&')}([^\\w]|$)`)
      return ![...texts].some(([other, text]) => other !== path && named.test(text))
    })
    .map((path) => `${path}: ${UNUSED_ADVICE} no file names this test helper, so delete it.`)
}

export const checkUnused = (rules, files, read) => [...keptUnused(rules, files, read), ...unusedTestSupport(rules, files, read)]

const blank = (text) => text.replace(/[^\n]/g, ' ')

export const maskLiterals = (text, style) => {
  if (!['slash', 'slash-regex', 'hash'].includes(style)) return text
  const slash = style !== 'hash'
  let masked = ''
  let i = 0
  const keep = (end) => {
    masked += text.slice(i, end)
    i = end
  }
  const hide = (open, end, close) => {
    masked += text.slice(i, i + open) + blank(text.slice(i + open, end - close)) + text.slice(end - close, end)
    i = end
  }
  while (i < text.length) {
    const char = text[i]
    const next = text[i + 1]
    if ((slash && char === '/' && next === '/') || (!slash && char === '#' && (i === 0 || /\s/.test(text[i - 1])))) {
      const end = text.indexOf('\n', i)
      hide(0, end === -1 ? text.length : end, 0)
    } else if (slash && char === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      hide(0, end === -1 ? text.length : end + 2, 0)
    } else if (style === 'slash-regex' && char === '/' && REGEX_CAN_START_AFTER.has(previousSignificant(text, i))) {
      hide(1, skipRegexLiteral(text, i) + 1, 1)
    } else if (text.startsWith('"""', i) || text.startsWith("'''", i)) {
      const quotes = text.slice(i, i + 3)
      const end = text.indexOf(quotes, i + 3)
      hide(3, end === -1 ? text.length : end + 3, 3)
    } else if (char === '`' || char === '"' || char === "'") {
      let j = i + 1
      while (j < text.length && text[j] !== char && (char === '`' || text[j] !== '\n')) j += text[j] === '\\' ? 2 : 1
      hide(1, Math.min(j + 1, text.length), text[j] === char ? 1 : 0)
    } else keep(i + 1)
  }
  return masked
}

const OPENERS = '([{'
const CLOSERS = ')]}'

const spanEnd = (text, start) => {
  let depth = 0
  let i = start
  while (i < text.length) {
    if (OPENERS.includes(text[i])) depth++
    else if (CLOSERS.includes(text[i]) && --depth === 0) {
      let next = i + 1
      while (/\s/.test(text[next] ?? '')) next++
      if (!OPENERS.includes(text[next] ?? '')) return i + 1
      i = next
      continue
    }
    i++
  }
  return text.length
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length

export const branchesInTableTests = (path, text, table, rules = {}) => {
  const masked = maskLiterals(text, styleOf(rules, path))
  const found = new Map()
  for (const start of table.table ?? []) {
    for (const match of masked.matchAll(new RegExp(start, 'g'))) {
      const from = match.index + match[0].length
      const body = masked.slice(from, spanEnd(masked, from))
      for (const branch of table.branch ?? []) {
        for (const hit of body.matchAll(new RegExp(branch, 'g'))) {
          const line = lineAt(masked, from + hit.index + hit[0].search(/\S/))
          if (!found.has(line)) found.set(line, hit[0].trim())
        }
      }
    }
  }
  return [...found].sort(([a], [b]) => a - b).map(([line, branch]) => ({ line, branch }))
}

export const checkTableTests = (rules, files, read) => {
  const legacy = isLegacy(rules)
  return (rules.language?.table_tests ?? []).flatMap((table) =>
    files
      .filter((path) => globToRegExp(table.files).test(path) && !legacy(path))
      .flatMap((path) =>
        branchesInTableTests(path, read(path), table, rules).map(
          ({ line, branch }) =>
            `${path}:${line}: branch (${branch}) inside a table test or a loop over test cases. Put the expected values in each row and assert every row the same way.`,
        ),
      ),
  )
}

const levelOf = (rules, path, text) => {
  const pyramid = rules.pyramid ?? {}
  if (matcher(pyramid.e2e)(path)) return 'e2e'
  if (matcher(pyramid.integration)(path)) return 'integration'
  if ((pyramid.integration_markers ?? []).some((marker) => text.includes(marker))) return 'integration'
  return 'unit'
}

export const countTests = (rules, files, read) => {
  const pyramid = rules.pyramid ?? {}
  const isTest = matcher(pyramid.tests)
  const counts = { unit: 0, integration: 0, e2e: 0 }
  for (const path of files.filter(isTest)) {
    const text = read(path)
    const casePattern = Object.entries(pyramid.test_case ?? {}).find(([glob]) => globToRegExp(glob).test(path))?.[1]
    if (!casePattern) continue
    counts[levelOf(rules, path, text)] += (text.match(new RegExp(casePattern, 'gm')) ?? []).length
  }
  return counts
}

export const checkPyramid = (rules, files, read) => {
  const counts = countTests(rules, files, read)
  const summary = `unit ${counts.unit} ≥ integration ${counts.integration} ≥ e2e ${counts.e2e}`
  const problems = []
  if (counts.unit < counts.integration) {
    problems.push(`test pyramid: ${summary} does not hold. Cover the logic with unit tests, keep integration tests for wiring.`)
  }
  if (counts.integration < counts.e2e) {
    problems.push(`test pyramid: ${summary} does not hold. Keep e2e for user journeys only.`)
  }
  return { counts, summary, problems }
}

export const jsonEntries = (node, path = '') => {
  if (Array.isArray(node)) {
    return node.flatMap((item) => {
      if (typeof item === 'string') return [{ path, value: item }]
      if (item && typeof item.source === 'string') return [{ path, value: item.source }]
      return []
    })
  }
  if (node && typeof node === 'object') {
    return Object.entries(node).flatMap(([key, value]) =>
      typeof value === 'string' ? [{ path, value: key }] : jsonEntries(value, path ? `${path}.${key}` : key),
    )
  }
  return []
}

const envEntries = (text) =>
  text
    .split('\n')
    .map((line) => line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=/)?.[1])
    .filter(Boolean)
    .map((value) => ({ path: '', value }))

const setupEntries = (text) => {
  const lines = text.split('\n')
  const entries = []
  for (let index = 0; index < lines.length; index++) {
    const run = lines[index].match(/^\s*(?:- )?run:\s*(.+)$/)
    if (!run) continue
    const indicator = run[1].replace(/\s+#.*$/, '').trim()
    if (!BLOCK_SCALAR.test(indicator)) {
      entries.push({ path: '', value: unquote(run[1]) })
      continue
    }
    const indent = lines[index].search(/\S/)
    const body = []
    while (index + 1 < lines.length && (!lines[index + 1].trim() || lines[index + 1].search(/\S/) > indent)) body.push(lines[++index].trim())
    const commands = body.filter(Boolean)
    const values = indicator.startsWith('>') ? [commands.join(' ')] : commands
    entries.push(...values.filter(Boolean).map((value) => ({ path: '', value })))
  }
  return entries
}

const REPOSITORY_STATE_GUARD = /^\s*(?:- )?if:.*\bhashFiles\(/m

const stepBlocks = (text) => {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => /^\s*steps:\s*$/.test(line))
  if (start === -1) return []
  const indent = lines.slice(start + 1).find((line) => /^\s*- /.test(line))?.search(/\S/) ?? -1
  const blocks = []
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && line.search(/\S/) < indent) break
    if (line.search(/\S/) === indent && /^\s*- /.test(line)) blocks.push([line])
    else if (blocks.length > 0) blocks.at(-1).push(line)
  }
  return blocks.map((block) => block.join('\n'))
}

export const presentEntries = (rules, { config = '', env = '', setup = '' }) => {
  const { capability_markers: _markers, ...ownRules } = rules
  return { env: envEntries(env), setup_steps: setupEntries(setup), config: yamlEntries(config), code_rules: jsonEntries(ownRules) }
}

export const fragmentEntries = (fragment = {}) =>
  Object.fromEntries(FRAGMENT_KINDS.map((kind) => [kind, kind === 'env' || kind === 'setup_steps' ? jsonEntries(fragment[kind] ?? []) : jsonEntries(fragment[kind] ?? {})]))

const globMatches = (glob, value) => {
  try {
    return globToRegExp(glob).test(value)
  } catch {
    return false
  }
}

export const entryMatches = (marker, entry) => marker.path === entry.path && (marker.value === entry.value || globMatches(marker.value, entry.value))

export const missingEntries = (markers, present) => markers.filter((marker) => !present.some((entry) => entryMatches(marker, entry)))

const SCALAR_RULE = 'A scalar has one owner; lists are joined in capability order and maps merged.'
const shapeOf = (node) => (Array.isArray(node) ? 'list' : node !== null && typeof node === 'object' ? 'map' : 'scalar')

export const fragmentConflicts = (capabilities) => {
  const owners = new Map()
  const problems = []
  const visit = (id, node, path) => {
    const shape = shapeOf(node)
    const seen = owners.get(path)
    if (!seen) owners.set(path, { id, shape, value: node })
    else if (seen.shape !== shape) problems.push(`capabilities ${seen.id} and ${id} set ${path} to a ${seen.shape} and a ${shape}. ${SCALAR_RULE}`)
    else if (shape === 'scalar' && seen.value !== node) {
      problems.push(`capabilities ${seen.id} and ${id} set ${path} to different values (${JSON.stringify(seen.value)}, ${JSON.stringify(node)}). ${SCALAR_RULE}`)
    }
    if (shape === 'map' && (!seen || seen.shape === 'map')) for (const [key, value] of Object.entries(node)) visit(id, value, `${path}.${key}`)
  }
  for (const [id, capability] of Object.entries(capabilities)) {
    for (const kind of ['config', 'code_rules']) if (kind in capability) visit(id, capability[kind], kind)
  }
  return problems
}

const LOCATIONS = { env: ENV_FILE, setup_steps: SETUP_FILE, config: CONFIG_FILE, code_rules: RULES_FILE }

export const checkCapabilities = (rules, sources) => {
  const markers = rules.capability_markers
  if (!markers) return []
  const config = sources.config ?? ''
  if (!/^capabilities:/m.test(config)) return [`${CONFIG_FILE}: capabilities is missing. List the chosen capability ids (skill harness-start, §1).`]
  const chosen = yamlEntries(config)
    .filter((entry) => entry.path === 'capabilities')
    .map((entry) => entry.value)
  const known = Object.keys(markers)
  const problems = chosen
    .filter((id) => !known.includes(id))
    .map((id) => `${CONFIG_FILE}: capability "${id}" is not in capability_markers of ${RULES_FILE} (known: ${known.join(', ')}).`)
  const fragments = Object.entries(markers).map(([id, fragment]) => ({ id, chosen: chosen.includes(id), entries: fragmentEntries(fragment) }))
  const present = presentEntries(rules, sources)
  const where = (entry) => (entry.path ? `${entry.path} → "${entry.value}"` : `"${entry.value}"`)
  for (const kind of FRAGMENT_KINDS) {
    for (const entry of present[kind]) {
      const owners = fragments.filter((fragment) => fragment.entries[kind].some((marker) => entryMatches(marker, entry)))
      if (owners.length === 0 || owners.some((owner) => owner.chosen)) continue
      problems.push(
        `${LOCATIONS[kind]}: ${where(entry)} belongs to capability ${owners.map((owner) => owner.id).join(' or ')}, which capabilities in ${CONFIG_FILE} does not choose. Remove it, or choose the capability (skill harness-start).`,
      )
    }
  }
  for (const fragment of fragments.filter((candidate) => candidate.chosen)) {
    for (const kind of FRAGMENT_KINDS) {
      for (const marker of missingEntries(fragment.entries[kind], present[kind])) {
        problems.push(
          `${LOCATIONS[kind]}: ${where(marker)} of capability ${fragment.id} is missing. Add it from capability_markers in ${RULES_FILE}, or drop ${fragment.id} from capabilities in ${CONFIG_FILE} (skill harness-start).`,
        )
      }
    }
  }
  for (const block of stepBlocks(sources.setup ?? '').filter((candidate) => !REPOSITORY_STATE_GUARD.test(candidate))) {
    for (const entry of setupEntries(block)) {
      const owners = fragments.filter((fragment) => fragment.chosen && fragment.entries.setup_steps.some((marker) => entryMatches(marker, entry)))
      if (owners.length === 0) continue
      problems.push(
        `${SETUP_FILE}: the step "${entry.value}" of capability ${owners.map((owner) => owner.id).join(' or ')} has no if: hashFiles('<a file it needs>') != ''. Guard it as the template's closing comment shows (skill harness-start, step 3).`,
      )
    }
  }
  return problems
}

export const checkLanguage = (rules, files) => {
  if ((rules.language?.product_source ?? []).length > 0) return []
  const implementation = (rules.implementation ?? []).map(globToRegExp)
  if (!files.some((file) => implementation.some((pattern) => pattern.test(file)))) return []
  return [
    `${RULES_FILE}: language.product_source is missing, so the slice CLI cannot tell product code at stage 2. Merge the stack pack's code_rules (capabilities.mjs apply); a repository that follows its own code sets it by hand (skill harness-start, Existing code).`,
  ]
}

export const DEFAULT_ROOTS = { backend: 'backend', frontend: 'frontend', ui: 'ui', e2e: 'e2e' }

const productRoots = (config) => {
  const roots = { ...DEFAULT_ROOTS }
  const lines = new Set()
  let inProduct = false
  let rootsIndent = -1
  config.split('\n').forEach((line, index) => {
    if (!line.trim() || /^\s*#/.test(line)) return
    const indent = line.search(/\S/)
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
  for (const [name, value] of Object.entries(parseYaml(config).product?.roots ?? {})) {
    const root = typeof value === 'string' ? value.replace(/^\.\//, '').replace(/\/+$/, '') : ''
    if (name in roots && root) roots[name] = root
  }
  return { roots, lines }
}

const rootUse = (name) =>
  new RegExp(
    [`(?:^|[\\s\`"'(,[{=!^])${name}/`, `\\bcd\\s+["']?${name}(?:$|[\\s"'&;|)/])`, `\\((?:[\\w.-]+\\|)*${name}(?:\\|[\\w.-]+)*\\)/`, `\\{(?:[\\w.-]+,)*${name}(?:,[\\w.-]+)*\\}/`].join('|'),
  )
const bareRoot = (name) => new RegExp(`(?:[[,]|:|^\\s*-)\\s*["']?${name}["']?\\s*(?:[\\],]|$)`)

const jsonStrings = (node, path = '') => {
  if (typeof node === 'string') return [{ path, value: node }]
  if (Array.isArray(node)) return node.flatMap((item) => jsonStrings(item, path))
  if (node && typeof node === 'object') {
    return Object.entries(node).flatMap(([key, value]) => {
      const child = path ? `${path}.${key}` : key
      if (child.endsWith('product.roots')) return []
      return [{ path, value: key, key: true }, ...jsonStrings(value, child)]
    })
  }
  return []
}

export const checkRoots = (rules, sources) => {
  const config = sources.config ?? ''
  const { roots, lines: rootLines } = productRoots(config)
  const current = Object.values(roots)
  const stale = Object.entries(DEFAULT_ROOTS).filter(([name, root]) => roots[name] !== root && !current.includes(root))
  if (stale.length === 0) return []
  const advice = (file, name) =>
    `still names the default root ${DEFAULT_ROOTS[name]}, but product.roots.${name} is ${roots[name]}. Run node .harness/bin/adapt-roots.mjs ${file} (skill harness-start, §3).`
  const staleIn = (value, inPaths) => stale.find(([name]) => rootUse(name).test(value) || (inPaths && (value === name || bareRoot(name).test(value))))
  const problems = []
  const scanLines = (file, text, skipped = new Set()) => {
    let inPaths = false
    text.split('\n').forEach((raw, index) => {
      const line = raw.replace(/(^|\s)#.*$/, '').trimEnd()
      if (line.search(/\S/) === 0) inPaths = /^paths:/.test(line)
      if (!line.trim() || skipped.has(index)) return
      const found = staleIn(line, inPaths && line.search(/\S/) > 0)
      if (found) problems.push(`${file}:${index + 1}: "${line.trim()}" ${advice(file, found[0])}`)
    })
  }
  scanLines(CONFIG_FILE, config, rootLines)
  const { capability_markers: markers = {}, ...ownRules } = rules
  const chosen = yamlEntries(config)
    .filter((entry) => entry.path === 'capabilities')
    .map((entry) => entry.value)
  const scanned = [
    ...jsonStrings(ownRules),
    ...Object.entries(markers)
      .filter(([id]) => chosen.includes(id))
      .flatMap(([id, fragment]) => jsonStrings(fragment, `capability_markers.${id}`)),
  ]
  for (const entry of scanned) {
    const found = staleIn(entry.value, !entry.key && entry.path.split('.').includes('paths'))
    if (found) problems.push(`${RULES_FILE}: ${entry.path ? `${entry.path} → ` : ''}"${entry.value}" ${advice(RULES_FILE, found[0])}`)
  }
  scanLines(SETUP_FILE, sources.setup ?? '')
  return problems
}

export const parseManifestCapabilities = (text) => {
  let capabilities
  try {
    capabilities = parseYaml(text).capabilities ?? {}
  } catch (error) {
    throw new Error(`harness.manifest.yml: ${error.message}`)
  }
  if (typeof capabilities !== 'object' || Array.isArray(capabilities)) throw new Error('harness.manifest.yml: capabilities must be a map of capability ids')
  return Object.fromEntries(Object.entries(capabilities).map(([id, capability]) => [id, capability ?? {}]))
}

export const capabilityMarkers = (text) =>
  Object.fromEntries(
    Object.entries(parseManifestCapabilities(text)).map(([id, { practices: _practices, instructions: _instructions, ask: _ask, default: _default, skeleton: _skeleton, ...fragment }]) => [id, fragment]),
  )

const trackedFiles = (root) =>
  execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((path) => path && existsSync(join(root, path)))

const textFile = (rules) => {
  const extensions = new Set([...DOCUMENT_EXTENSIONS, ...Object.keys(commentSyntax(rules)), ...(rules.language?.text_extensions ?? [])])
  return (path) => extensions.has(extname(path))
}

const IDENTIFIER_PART = /\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+|[\p{Lo}\p{Lt}\p{Lm}]+/gu
const identifierParts = (text) => [...text.matchAll(IDENTIFIER_PART)].map((match) => ({ text: match[0], start: match.index }))
const PLURAL = new Set(['', 's', 'es'])
const WORD_JOIN = /^[\s_.\-/]?$/

const firstWordMatch = (line, entries) => {
  const parts = identifierParts(line)
  const lower = parts.map((part) => part.text.toLowerCase())
  for (let at = 0; at < parts.length; at += 1) {
    for (const entry of entries) {
      const last = entry.length - 1
      const fits = entry.every((word, offset) => {
        const part = lower[at + offset]
        if (part === undefined) return false
        if (offset > 0 && !WORD_JOIN.test(line.slice(parts[at + offset - 1].start + parts[at + offset - 1].text.length, parts[at + offset].start))) return false
        return offset === last ? part.startsWith(word) && PLURAL.has(part.slice(word.length)) : part === word
      })
      if (fits) return line.slice(parts[at].start, parts[at + last].start + entry[last].length)
    }
  }
  return undefined
}

const MIN_CODE_NAME = 4

export const glossaryCodeNames = (glossary) => {
  const names = glossary
    .split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .flatMap((line) => [...line.matchAll(/`([^`]+)`/g)].map((match) => identifierParts(match[1]).map((part) => part.text.toLowerCase())))
    .filter((parts) => parts.join('').length >= MIN_CODE_NAME)
  return [...new Map(names.map((parts) => [parts.join(' '), parts])).values()]
}

export const checkDomainFreePaths = (rules, files, read, glossary) => {
  const paths = rules.domain_free ?? []
  const names = glossaryCodeNames(glossary)
  if (paths.length === 0 || names.length === 0) return []
  const domainFree = matcher(paths)
  const isText = textFile(rules)
  return files
    .filter((path) => isText(path) && domainFree(path))
    .flatMap((path) =>
      read(path)
        .split('\n')
        .flatMap((line, index) => {
          for (const identifier of line.match(/[\p{L}][\p{L}\p{N}_-]*/gu) ?? []) {
            const name = names.find((entry) => firstWordMatch(identifier, [entry]))
            if (name) {
              return [
                `${path}:${index + 1}: "${identifier}" is the domain word \`${name.join('')}\` from the glossary. ${paths.join(', ')} is shared by every feature and names nothing of the domain: take the content through generic props or children.`,
              ]
            }
          }
          return []
        }),
    )
}

const LIKENESS_THRESHOLD = 0.9
const LIKENESS_MIN_LINES = 10
const productSource = (rules) => {
  const globs = rules.language?.product_source ?? []
  return globs.length > 0 ? matcher(globs) : () => false
}
const NOT_LEARNED = /(^|\/)(node_modules|build|dist|\.git)\//

const meaningfulLines = (text) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^(package|import)\b/.test(line))

const likeness = (left, right) => {
  const counts = new Map()
  for (const line of right) counts.set(line, (counts.get(line) ?? 0) + 1)
  let shared = 0
  for (const line of left) {
    const remaining = counts.get(line) ?? 0
    if (remaining > 0) {
      shared += 1
      counts.set(line, remaining - 1)
    }
  }
  return (2 * shared) / (left.length + right.length)
}

const fileName = (path) => path.split('/').at(-1)

export const checkReferenceLikeness = (rules, files, read, reference) => {
  const isSource = productSource(rules)
  const byName = new Map()
  for (const [path, text] of reference) byName.set(fileName(path), [...(byName.get(fileName(path)) ?? []), [path, meaningfulLines(text)]])
  return files
    .filter((path) => isSource(path) && !path.startsWith('.harness/') && byName.has(fileName(path)))
    .flatMap((path) => {
      const mine = meaningfulLines(read(path))
      if (mine.length < LIKENESS_MIN_LINES) return []
      const [closest, score] = byName
        .get(fileName(path))
        .map(([candidate, lines]) => [candidate, likeness(mine, lines)])
        .sort((left, right) => right[1] - left[1])[0]
      return score >= LIKENESS_THRESHOLD ? [`${path} is nearly the same as the reference ${closest} (${Math.round(score * 100)}%)`] : []
    })
}

const referenceFiles = (root, rules) => {
  const isSource = productSource(rules)
  const base = join(root, '.harness', 'reference')
  if (!existsSync(base)) return new Map()
  return new Map(
    readdirSync(base, { recursive: true })
      .map(String)
      .filter((path) => isSource(path) && !NOT_LEARNED.test(path))
      .map((path) => [path, readFileSync(join(base, path), 'utf8')]),
  )
}

export const baseline = (rules, files, read) => {
  const withoutLegacy = { ...rules, legacy: [] }
  const offending = checkComments(withoutLegacy, files, read)
    .map((problem) => problem.split(':')[0])
    .filter((path) => path !== RULES_FILE)
  return [...new Set(offending)].sort()
}

export const DEFAULT_GLOSSARY = join('docs', 'GLOSSARY.md')
const glossaryPath = (config) => parseYaml(config).paths?.glossary ?? DEFAULT_GLOSSARY

const CHECKS = ['baseline', 'comments', 'test-support', 'unused', 'table-tests', 'domain', 'language', 'capabilities', 'roots', 'pyramid', 'likeness']

export const run = (argv, root = '.') => {
  if (argv[0] === 'capability-markers') {
    console.log(JSON.stringify(capabilityMarkers(readFileSync(argv[1] ?? join(root, '.harness', 'reference', 'harness.manifest.yml'), 'utf8')), null, 2))
    return 0
  }
  const rulesPath = join(root, RULES_FILE)
  if (!existsSync(rulesPath)) {
    console.error(`${RULES_FILE} is missing. Run skill harness-start to create it.`)
    return 2
  }
  const only = argv[0]
  if (only && !CHECKS.includes(only)) {
    console.error(`code-rules: unknown check "${only}". Run it with no argument for every check, or with one of: ${CHECKS.join(', ')}`)
    return 2
  }
  const rules = JSON.parse(readFileSync(rulesPath, 'utf8'))
  const files = trackedFiles(root)
  const read = (path) => readFileSync(join(root, path), 'utf8')
  if (only === 'baseline') {
    console.log(JSON.stringify(baseline(rules, files, read), null, 2))
    return 0
  }
  const optional = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : '')
  const problems = [...checkLegacy(rules, files)]
  if (!only || only === 'comments') problems.push(...checkComments(rules, files, read))
  if (!only || only === 'test-support') problems.push(...checkTestSupport(rules, files, read))
  if (!only || only === 'unused') problems.push(...checkUnused(rules, files, read))
  if (!only || only === 'table-tests') problems.push(...checkTableTests(rules, files, read))
  if (!only || only === 'domain') problems.push(...checkDomainFreePaths(rules, files, read, optional(glossaryPath(optional(CONFIG_FILE)))))
  if (!only || only === 'language') problems.push(...checkLanguage(rules, files))
  if (!only || only === 'capabilities') {
    problems.push(...checkCapabilities(rules, { config: optional(CONFIG_FILE), env: optional(ENV_FILE), setup: optional(SETUP_FILE) }))
  }
  if (!only || only === 'roots') problems.push(...checkRoots(rules, { config: optional(CONFIG_FILE), setup: optional(SETUP_FILE) }))
  let summary = ''
  if (!only || only === 'pyramid') {
    const pyramid = checkPyramid(rules, files, read)
    for (const advice of pyramid.problems) console.warn(`! ${advice} (advice only: the pyramid is a guide, not a gate)`)
    summary = ` (${pyramid.summary}${pyramid.problems.length > 0 ? ', see the advice above' : ''})`
  }
  if (!only || only === 'likeness') {
    for (const advice of checkReferenceLikeness(rules, files, read, referenceFiles(root, rules))) {
      console.warn(`! ${advice}: record the task that needs it under "Decisions the agent made" (advice only)`)
    }
  }
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) {
    console.error(`✗ ${problems.length} code rule violation(s)`)
    return 1
  }
  const legacyCount = (rules.legacy ?? []).length
  const legacyNote = legacyCount > 0 ? `, ${legacyCount} legacy file(s) still to fix` : ''
  const domainNote = (rules.domain_free ?? []).length > 0 ? `, no glossary code names in ${rules.domain_free.join(', ')}` : ''
  const capabilityNote = rules.capability_markers ? ', only the chosen capabilities' : ''
  const tableNote = (rules.language?.table_tests ?? []).length > 0 ? ', no branches in table tests' : ''
  console.log(`✓ code rules: no comments in implementation, nothing kept unused${tableNote}; test pyramid${summary}${domainNote}${capabilityNote}${legacyNote}`)
  return 0
}

if (runsAsCli(import.meta.url)) process.exit(run(process.argv.slice(2)))
