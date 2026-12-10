import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { SliceError } from './slice-stages.mjs'
import { testsOf } from './slice-state.mjs'
import { CODESPACE_BUILD, configValue } from './config.mjs'
import { readConfigValue, missingTestOne, unresolvedTestFile, readUiPaths, readHumanGateGlobs, isGlob, listedIn, repositoryOf, repositoryFiles, rulesOf, globPattern, headerList, sliceName, globsOverlap, fixedPart } from './slice-repo.mjs'

export const touchesUi = (dir, root) => {
  const spec = join(dir, 'spec.md')
  if (!existsSync(spec)) return false
  const uiPaths = readUiPaths(root)
  return headerList(readFileSync(spec, 'utf8'), 'Touches').some((glob) => uiPaths.some((path) => glob === path || glob.startsWith(`${path}/`)))
}

export const acsOf = (dir) => {
  const spec = join(dir, 'spec.md')
  if (!existsSync(spec)) throw new SliceError(`${spec} is missing`)
  const ids = [...readFileSync(spec, 'utf8').matchAll(/\*\*(AC-\d+)\*\*/g)].map((match) => match[1])
  if (ids.length === 0) throw new SliceError(`${spec} has no acceptance criteria written as **AC-n**`)
  return [...new Set(ids)]
}

const TEST_TASK = /^- \[[ xX]\] (T\d+[a-z]?) (Red|Guard|E2E): `([^`]+)`(?: in `([^`]+)`)?/

const TEST_TASK_HEAD = /^(- \[[ xX]\] )T\d+[a-z]? (Red|Guard|E2E):/

const ANY_TASK = /^- \[[ xX]\] (T\d+[a-z]?)\b/

const stageWorkTasks = (dir) => {
  const tasks = join(dir, 'tasks.md')
  if (!existsSync(tasks)) return []
  return readFileSync(tasks, 'utf8')
    .split('\n')
    .filter((line) => ANY_TASK.test(line) && !TEST_TASK.test(line))
    .map((line) => line.match(ANY_TASK)[1])
}

export const stageWorkProblem = (dir) => {
  const ids = stageWorkTasks(dir)
  return ids.length
    ? `tasks.md: ${ids.join(', ')} are not test tasks (Txxx Red|Guard|E2E: \`test\` in \`file\`). Docs, acceptance, drift and the handover are pipeline stages, not tasks: remove those lines.`
    : null
}

const testTaskLines = (dir) => {
  const tasks = join(dir, 'tasks.md')
  const lines = []
  if (!existsSync(tasks)) return lines
  let ac = null
  for (const line of readFileSync(tasks, 'utf8').split('\n')) {
    if (/^#+\s/.test(line)) ac = line.match(/^#+\s*(AC-\d+)\b/)?.[1] ?? null
    const task = line.match(TEST_TASK)
    if (task) lines.push({ id: task[1], ac, kind: task[2].toLowerCase(), test: task[3], file: task[4] ?? null })
  }
  return lines
}

const testTasksOf = (dir) => testTaskLines(dir).filter((line) => line.ac)

const outsideAcProblems = (dir) => {
  const ids = [...new Set(testTaskLines(dir).filter((line) => !line.ac).map((line) => line.id))]
  return ids.length ? [`${ids.join(', ')} sit under no "### AC-n" heading, so no cycle would run them: put each test line right under the heading of the AC it proves`] : []
}

export const freeTaskId = (dir, id) => {
  const used = new Set(testTasksOf(dir).map((line) => line.id))
  const base = id.match(/^T\d+/)[0]
  return [...'abcdefghijklmnopqrstuvwxyz'].map((letter) => `${base}${letter}`).find((candidate) => !used.has(candidate))
}

export const regroupAsGuard = (dir, id, moved, newId) => {
  const path = join(dir, 'tasks.md')
  const lines = readFileSync(path, 'utf8').split('\n')
  const isMoved = (line) => {
    const task = line.match(TEST_TASK)
    return task?.[1] === id && moved.some((test) => test.test === task[3] && (test.file ?? null) === (task[4] ?? null))
  }
  const retag = (line) => line.replace(TEST_TASK_HEAD, `$1${newId} Guard:`)
  if (newId === id) return writeFileSync(path, lines.map((line) => (isMoved(line) ? retag(line) : line)).join('\n'))
  const kept = lines.filter((line) => !isMoved(line))
  kept.splice(kept.findLastIndex((line) => line.match(TEST_TASK)?.[1] === id) + 1, 0, ...lines.filter(isMoved).map(retag))
  writeFileSync(path, kept.join('\n'))
}

export const taskGroupProblems = (dir) => {
  const problems = outsideAcProblems(dir)
  const seen = new Map()
  testTasksOf(dir).forEach((line, index, lines) => {
    const first = seen.get(line.id)
    if (!first) return seen.set(line.id, line)
    if (lines[index - 1].id !== line.id && !problems.some((problem) => problem.startsWith(`${line.id} `))) {
      problems.push(`${line.id} lines are not next to each other: one cycle's tests sit together, so move every ${line.id} line under the first one`)
    } else if (line.kind !== first.kind || line.ac !== first.ac) {
      problems.push(`${line.id} mixes ${first.kind === line.kind ? `${first.ac} and ${line.ac}` : `${first.kind} and ${line.kind}`}: every test of one cycle has the same kind (Red, Guard or E2E) and the same AC, so give the other test its own task ID`)
    }
  })
  return problems
}

export const uncoveredAcProblems = (dir) => {
  if (!existsSync(join(dir, 'tasks.md'))) return []
  const covered = new Set(testTasksOf(dir).map((line) => line.ac))
  const missing = acsOf(dir).filter((ac) => !covered.has(ac))
  return missing.length ? [`${missing.join(', ')} ${missing.length > 1 ? 'have' : 'has'} no test line: put at least one Red, Guard or E2E line under the "### AC-n" heading of each, or drop the AC from spec.md`] : []
}

export const cyclesOf = (dir, acs) => {
  const problems = taskGroupProblems(dir)
  if (problems.length) throw new SliceError(`tasks.md:\n- ${problems.join('\n- ')}`)
  const cycles = []
  for (const { id, ac, kind, test, file } of testTasksOf(dir)) {
    const own = cycles.find((cycle) => cycle.id === id)
    if (own) own.tests.push({ test, file })
    else cycles.push({ id, ac, kind, test, file, tests: [{ test, file }] })
  }
  const covered = new Set(cycles.map((cycle) => cycle.ac))
  for (const ac of acs) if (!covered.has(ac)) cycles.push({ id: ac, ac, kind: 'red', test: null, file: null })
  return cycles.sort((a, b) => acs.indexOf(a.ac) - acs.indexOf(b.ac))
}

export const journeysOf = (dir, state) => {
  const spec = join(dir, 'spec.md')
  const featureMap = existsSync(spec) ? headerList(readFileSync(spec, 'utf8'), 'Feature map') : []
  const scenarios = state.cycles.filter((cycle) => cycle.kind === 'e2e').flatMap((cycle) => testsOf(cycle).map(({ test }) => test))
  return [...new Set([...featureMap, ...scenarios])]
}

export const SHARED_CONSENT = /^Consent:\s*see\s+(specs\/[^\s/]+\/brief\.md)\s*$/m
const OWN_CONSENT = /^Consent:[ \t]*["“'][^<\n]*[^\s<"“”'][^<\n]*["”']/m
export const ANY_CONSENT = /^Consent:\s*\S+/m

export const briefText = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '')

const OPERATOR_CHECK = /^Operator check:[ \t]*[^\s<][^<\n]*$/m

export const operatorChecked = (dir) => {
  const brief = briefText(join(dir, 'brief.md'))
  const shared = brief.match(SHARED_CONSENT)
  return OPERATOR_CHECK.test(brief) || (shared !== null && OPERATOR_CHECK.test(briefText(join(dir, '..', '..', shared[1]))))
}

const featureBriefOf = (dir) => {
  const own = join(dir, 'brief.md')
  const shared = briefText(own).match(SHARED_CONSENT)
  return shared ? join(dir, '..', '..', shared[1]) : own
}

const GATES_SECTION = /^## Human gates touched[^\n]*\n((?:[ \t]*(?:-.*)?\n?)*)/m

export const approvedGates = (dir) => {
  const brief = briefText(featureBriefOf(dir))
  if (!OPERATOR_CHECK.test(brief)) return []
  const section = brief.match(GATES_SECTION)?.[1] ?? ''
  return section
    .split('\n')
    .map((line) => line.match(/^\s*-\s*`?([^\s`]+)`?/)?.[1])
    .filter((entry) => entry && !/^none$/i.test(entry))
}

export const consentGiven = (dir) => {
  const brief = briefText(join(dir, 'brief.md'))
  const shared = brief.match(SHARED_CONSENT)
  if (!shared) return OWN_CONSENT.test(brief)
  const featureBrief = briefText(join(dir, '..', '..', shared[1]))
  const slice = dir.split('/').filter(Boolean).pop()
  return OWN_CONSENT.test(featureBrief) && !SHARED_CONSENT.test(featureBrief) && featureBrief.includes(`specs/${slice}`)
}

export const sharedConsentProblem = (dir) => {
  const shared = briefText(join(dir, 'brief.md')).match(SHARED_CONSENT)
  if (!shared || consentGiven(dir)) return null
  const featureBrief = briefText(join(dir, '..', '..', shared[1]))
  const slice = dir.split('/').filter(Boolean).pop()
  if (!featureBrief) return `brief.md points at ${shared[1]}, which does not exist.`
  if (!OWN_CONSENT.test(featureBrief) || SHARED_CONSENT.test(featureBrief)) return `brief.md points at ${shared[1]}, which has no Consent in the requester's quoted words.`
  return `brief.md points at ${shared[1]}, but its "## Slices" does not list specs/${slice}. Add the slice there, or ask the requester to consent to it in this brief.`
}

const CHOICE_OPTIONS = /\(a\)\s*[^\s<(].*\(b\)\s*[^\s<(]/
const CHOICE_ANSWER = /Answer:[ \t]*["“'][^<\n]*[^\s<"“”'][^<\n]*["”']/
const NO_CHOICES = /^none\b/i

const choicesOf = (brief) => {
  const lines = brief.split('\n')
  const start = lines.findIndex((line) => /^## Choices\b/.test(line))
  if (start === -1) return null
  const end = lines.findIndex((line, index) => index > start && /^(## |Consent:)/.test(line))
  return lines.slice(start + 1, end === -1 ? undefined : end).map((line) => line.match(/^\s*-\s+(.*\S)/)?.[1]).filter(Boolean)
}

const pointOf = (choice) => choice.split(/:\s*\(a\)|\s*\(a\)/)[0].trim().slice(0, 60)

export const choiceProblems = (dir, { answered = false } = {}) => {
  const brief = briefText(featureBriefOf(dir))
  if (!brief) return []
  const choices = choicesOf(brief)
  if (!choices?.length) {
    return ['brief.md needs "## Choices": each point the request leaves open (a rule, a limit, and what a person sees when the action fails, finds nothing, is refused or meets someone else\'s change) on one line with the options you prepared, the recommended one first: "- <point>: (a) <option> (b) <option>"; or "- none" when the request settles all of them. The requester picks with the consent (harness-loop §2).']
  }
  const open = choices.filter((choice) => !NO_CHOICES.test(choice))
  const unprepared = open.filter((choice) => !CHOICE_OPTIONS.test(choice)).map((choice) => `Choice "${pointOf(choice)}" offers no options: "- <point>: (a) <recommended option> (b) <another>"`)
  const unanswered = answered ? open.filter((choice) => CHOICE_OPTIONS.test(choice) && !CHOICE_ANSWER.test(choice)).map((choice) => `Choice "${pointOf(choice)}" has no answer: ask it with the consent and end its line with the requester's words, Answer: "<their words>". Never pick for them.`) : []
  return [...unprepared, ...unanswered]
}

const MAX_ACCEPTANCE_CRITERIA = 8

export const investProblems = (dir) => {
  const spec = readFileSync(join(dir, 'spec.md'), 'utf8')
  const brief = existsSync(join(dir, 'brief.md')) ? readFileSync(join(dir, 'brief.md'), 'utf8') : ''
  const criteria = [...spec.matchAll(/\*\*(AC-\d+)\*\*(.*)/g)]
  const problems = []
  if (!/^Prerequisites:\s*\S+/m.test(spec)) problems.push('Independent: spec.md needs a "Prerequisites:" line (spec numbers or none)')
  if (existsSync(join(dir, 'brief.md')) && !/^Value:\s*\S+/m.test(brief)) problems.push('Valuable: brief.md needs a "Value:" line saying who benefits and how')
  if (new Set(criteria.map((match) => match[1])).size > MAX_ACCEPTANCE_CRITERIA) {
    problems.push(`Small: more than ${MAX_ACCEPTANCE_CRITERIA} acceptance criteria. Split the spec into thinner vertical slices`)
  }
  for (const [, id, text] of criteria) {
    if (!/\bGiven\b/.test(text) || !/\bWhen\b/.test(text) || !/\bThen\b/.test(text)) {
      problems.push(`Testable: ${id} is not written as Given / When / Then`)
    }
  }
  if (/\[NEEDS CLARIFICATION/.test(spec)) problems.push('Negotiable and Estimable: spec.md still has [NEEDS CLARIFICATION] markers')
  return problems
}

export const codespaceBuildNote = (dir) => {
  const reached = touchesOf(dir).filter((touch) => CODESPACE_BUILD.some((input) => globsOverlap(touch, input) || touch.startsWith(`${input}/`)))
  return reached.length ? `\n! ${reached.join(', ')} changes what the Codespace is built from: when the tests need it, apply it here with the same commands (postCreateCommand, bootstrap-tools.sh), never by hand; start asks for the rebuild before the next run` : ''
}

const DEFAULT_FEATURE_MAP = 'docs/FEATURE_MAP.md'

export const plannedCompanions = (dir) => {
  const root = repositoryOf(dir)
  const spec = readFileSync(join(dir, 'spec.md'), 'utf8')
  const touches = headerList(spec, 'Touches')
  const checked = headerList(spec, 'Checked')
  const rules = (rulesOf(root).companions ?? []).flatMap((rule) => {
    const reached = touches.filter((touch) => globsOverlap(touch, rule.when) && !rule.also.includes(touch))
    return reached.length ? [{ reached, also: rule.also, why: rule.why }] : []
  })
  const journeys = headerList(spec, 'Feature map')
  const featureMap = readConfigValue(root, 'feature_map', 'paths') ?? DEFAULT_FEATURE_MAP
  return { touches, checked, rules, journeys, featureMap }
}

const TEMPORARY = /^(.+?)\s+until\s+(?:specs\/)?([^\s/]+)\/?$/

const temporaryOf = (dir) =>
  existsSync(join(dir, 'spec.md')) ? headerList(readFileSync(join(dir, 'spec.md'), 'utf8'), 'Temporary').map((item) => ({ item, match: item.match(TEMPORARY) })) : []

const siblingSlices = (dir) => {
  const parent = dirname(resolve(dir))
  return readdirSync(parent).map((name) => join(parent, name)).filter((other) => existsSync(join(other, 'spec.md')))
}

export const temporaryLeftFor = (dir) =>
  siblingSlices(dir)
    .filter((other) => sliceName(other) !== sliceName(dir))
    .flatMap((other) => temporaryOf(other).filter(({ match }) => match?.[2] === sliceName(dir)).map(({ match }) => ({ path: match[1].replace(/^`|`$/g, ''), from: sliceName(other) })))

const temporaryProblems = (dir, touches) => {
  const names = siblingSlices(dir).map(sliceName)
  const own = temporaryOf(dir).flatMap(({ item, match }) =>
    !match ? [`Temporary: "${item}" is not "<path> until <slice>"`]
    : match[2] === sliceName(dir) || !names.includes(match[2]) ? [`Temporary: ${match[2]} is not another slice of this feature: name the slice that takes ${match[1]} out`]
    : [])
  const left = temporaryLeftFor(dir)
    .filter(({ path }) => !listedIn(touches, path))
    .map(({ path, from }) => `Temporary: ${from} left temporary code in ${path} for this slice to take out. Add it to "Touches:" and a task that removes it.`)
  return [...own, ...left]
}

export const planProblems = (dir) => {
  const root = repositoryOf(dir)
  const spec = readFileSync(join(dir, 'spec.md'), 'utf8')
  const { touches, checked, rules, journeys, featureMap } = plannedCompanions(dir)
  const problems = [...temporaryProblems(dir, touches)]
  for (const { reached, also, why } of rules) {
    const missing = also.filter((path) => !listedIn(touches, path) && !listedIn(checked, path))
    if (missing.length) {
      problems.push(`Touches: ${reached.join(', ')} brings along ${missing.join(', ')}${why ? ` (${why})` : ''}. Add them to "Touches:" and to the plan, or to "Checked:" when they already fit, with the reason in plan.md.`)
    }
  }
  if (journeys.length && !listedIn(touches, featureMap)) {
    problems.push(`Feature map: ${journeys.join(', ')} changes a journey, so the plan updates ${featureMap}. Add it to "Touches:" and to the plan.`)
  }
  const named = headerList(spec, 'Human gates')
  const gates = touches.length ? readHumanGateGlobs(root) : []
  const ask = 'Name it on "Human gates:", explain it in the brief in plain words and ask the requester with the consent (Operator check:).'
  const approved = approvedGates(dir)
  const isApproved = (gate, path) => approved.some((entry) => entry === gate || entry === path || globPattern(entry).test(path))
  const approvedNote = (subject, gate) =>
    `Human gates: ${subject} reaches the human gate ${gate}, which the requester already approved for this feature (Operator check in ${featureBriefOf(dir)}). Name it on "Human gates:" and go on: no new question.`
  for (const path of touches.filter((touch) => !isGlob(touch))) {
    const gate = gates.find((glob) => globPattern(glob).test(path))
    if (gate && !named.some((entry) => entry === gate || entry === path || globPattern(entry).test(path))) {
      problems.push(isApproved(gate, path) ? approvedNote(path, gate) : `Human gates: ${path} is a human gate (${gate} in .harness/config.yml). ${ask}`)
    }
  }
  const globTouches = touches.filter(isGlob)
  const files = globTouches.length && gates.length ? repositoryFiles(root) : []
  for (const touch of globTouches) {
    const reached = gates.filter((gate) => gateReached(touch, gate, files) && !named.some((entry) => entry === gate || globPattern(gate).test(entry)))
    for (const gate of reached) problems.push(isApproved(gate, gate) ? approvedNote(touch, gate) : `Human gates: ${touch} reaches the human gate ${gate} (.harness/config.yml). ${ask}`)
  }
  return problems
}

const gateReached = (touch, gate, files) =>
  globsOverlap(touch, gate) &&
  ((fixedPart(touch) !== '' && fixedPart(gate) !== '') || files.some((file) => globPattern(touch).test(file) && globPattern(gate).test(file)))

export const missingTestOneHint = (name) =>
  `commands.test_one.${name} is missing, so no command runs it alone. .harness/config.yml is a human gate: put it on "Touches:" and "Human gates:" and ask the requester in the brief (Operator check:) now, or move the test under a package that has a test_one entry.`

export const testCommandProblems = (dir) => {
  const root = repositoryOf(dir)
  return testTasksOf(dir).flatMap(({ id, file }) => {
    const unresolved = unresolvedTestFile(root, file)
    if (unresolved) return [`${id}: ${unresolved}`]
    const name = missingTestOne(root, file)
    return name ? [`${id}: ${file} is in no package of commands.test_one; ${missingTestOneHint(name)}`] : []
  })
}

export const DEFAULT_SHARED_FILES = ['.github/workflows/**']

export const prerequisitesOf = (dir) =>
  headerList(readFileSync(join(dir, 'spec.md'), 'utf8'), 'Prerequisites').map((item) => item.replace(/^specs\//, '').replace(/\/$/, ''))

export const touchesOf = (dir) => headerList(readFileSync(join(dir, 'spec.md'), 'utf8'), 'Touches')

const readSharedFiles = (root) => {
  const listed = configValue(root, 'parallel.shared')
  return Array.isArray(listed) && listed.length > 0 ? listed : DEFAULT_SHARED_FILES
}

const inLineAdvice = (waiting) =>
  `${waiting.join(', ')} ${waiting.length > 1 ? 'wait' : 'waits'} in line. Slices wait only for the feature's first slice: it holds what several of them use (contracts, data schema, shared types, routes, the signatures another slice calls, with placeholder bodies) and none of their behaviour. Name it alone on "Prerequisites:" of the others in spec.md and they run together.`

export const buildRounds = (dirs) => {
  const names = dirs.map(sliceName)
  const done = new Set()
  const rounds = []
  let waiting = [...dirs]
  while (waiting.length > 0) {
    const round = waiting.filter((dir) => prerequisitesOf(dir).filter((name) => names.includes(name)).every((name) => done.has(name)))
    if (round.length === 0) throw new SliceError(`"Prerequisites:" goes in a circle among ${waiting.map(sliceName).join(', ')}: one of them comes first`)
    for (const dir of round) done.add(sliceName(dir))
    waiting = waiting.filter((dir) => !round.includes(dir))
    rounds.push(round)
  }
  return rounds
}

const sharedTouches = (round, shared) => {
  const touches = round.map(touchesOf)
  const both = touches.flatMap((own, index) => own.filter((glob) => touches.some((other, at) => at !== index && other.some((theirs) => globsOverlap(glob, theirs)))))
  const files = [...new Set(both)]
  if (files.length === 0) return []
  const rebuilt = files.filter((glob) => shared.some((file) => globsOverlap(glob, file)))
  return [`   both change ${files.join(', ')}: the slice that finishes later merges the feature branch at stage 10, resolves them and passes its checks and acceptance again${rebuilt.length ? `; regenerate ${rebuilt.join(', ')} there rather than merging their lines` : ''}`]
}

export const describeRounds = (dirs, root = '.') => {
  const rounds = buildRounds(dirs)
  const shared = readSharedFiles(root)
  const lines = rounds.flatMap((round, index) => [`${index + 1}. ${round.map(sliceName).join(', ')}${round.length > 1 ? ' (together: each in its own worktree and branch)' : ''}`, ...sharedTouches(round, shared)])
  const waiting = (rounds.some((round) => round.length > 1) ? rounds.slice(2) : rounds.slice(1)).flat().map(sliceName)
  return [...lines, ...(waiting.length ? [inLineAdvice(waiting)] : [])].join('\n')
}
