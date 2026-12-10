import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { configValue, runsAsCli } from '../../../bin/config.mjs'
import { CYCLE_STAGES, ORDER, STAGES } from '../../../bin/slice-stages.mjs'

export const PLUGIN_ENGINE = { STAGES, ORDER, CYCLE_STAGES }
const asked = new Map()
const askEngine = (path) => {
  if (!existsSync(path)) return null
  const version = statSync(path).mtimeMs
  const cached = asked.get(path)
  if (cached?.version === version) return cached.engine
  let engine = null
  try {
    for (const runtime of ['node', process.execPath]) {
      try {
        const answer = JSON.parse(execFileSync(runtime, [path, 'stages'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }))
        if (Array.isArray(answer.ORDER) && answer.STAGES && Array.isArray(answer.CYCLE_STAGES)) engine = answer
      } catch {}
      if (engine) break
    }
  } catch {
    engine = null
  }
  asked.set(path, { version, engine })
  return engine
}
export const engineOf = async (root, pluginEngine = PLUGIN_ENGINE) => askEngine(join(root, '.harness', 'bin', 'slice.mjs')) ?? pluginEngine

const LANE_OF_STAGE = { 'refactor-tests': 'tidy', 'refactor-code': 'tidy' }
const laneOfStage = (name) => LANE_OF_STAGE[name] ?? name
const NO_ENGINE = { STAGES: {}, ORDER: [], CYCLE_STAGES: [] }

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

const titleOf = (dir) => {
  const spec = join(dir, 'spec.md')
  if (!existsSync(spec)) return null
  const heading = readFileSync(spec, 'utf8')
    .split('\n')
    .find((line) => line.startsWith('# '))
  return heading ? heading.slice(2).trim() : null
}

export { configValue }

const stagePosition = (engine, stage) => {
  if (stage === 'done') return engine.ORDER.length
  const index = engine.ORDER.findLastIndex((id) => id <= Number(stage))
  return index < 0 ? 0 : index
}
const laneOf = (engine, state, started) => {
  if (state.stage === 'done') return 'done'
  if (!started) return 'queue'
  const id = engine.ORDER[stagePosition(engine, state.stage)]
  return id === undefined ? 'queue' : laneOfStage(engine.STAGES[id])
}
const lanesOf = (engine) => ['queue', ...new Set(engine.ORDER.map((id) => laneOfStage(engine.STAGES[id]))), 'done']
export const layersOf = (engine) => {
  const cycle = new Set(engine.CYCLE_STAGES.map((id) => laneOfStage(engine.STAGES[id])))
  return Object.fromEntries(lanesOf(engine).map((lane) => [lane, lane === 'queue' || lane === 'done' ? 'request' : cycle.has(lane) ? 'cycle' : 'slice']))
}

const lastVerdict = (state) => {
  const verdict = (state.verdicts ?? []).at(-1)
  return verdict ? { stage: verdict.stage, value: verdict.value, note: verdict.note ?? '', at: verdict.at } : null
}

export const sliceOf = (dir, id, engine = NO_ENGINE) => {
  const recorded = readJson(join(dir, '.slice-state.json'))
  const state = recorded ?? (existsSync(join(dir, 'spec.md')) ? { stage: engine.ORDER[0] } : null)
  if (!state) return null
  const cycles = state.cycles ?? []
  const verdicts = state.verdicts ?? []
  const done = state.stage === 'done'
  const cycleIndex = Math.min(state.cycle ?? 0, cycles.length)
  const cycle = done ? null : cycles[cycleIndex] ?? null
  return {
    id,
    title: titleOf(dir) ?? id,
    stage: state.stage,
    position: stagePosition(engine, state.stage),
    lane: laneOf(engine, state, Boolean(recorded)),
    queued: !recorded,
    done,
    blocked: state.blocked || null,
    acs: state.acs ?? [],
    acsDone: state.acsDone ?? [],
    cycles: cycles.length,
    cyclesDone: done ? cycles.length : cycleIndex,
    inCycle: !done && engine.CYCLE_STAGES.includes(Number(state.stage)),
    cycle: cycle ? { id: cycle.id, ac: cycle.ac, kind: cycle.kind, test: cycle.tests?.length > 1 ? cycle.tests.map((own) => own.test).join(', ') : cycle.test } : null,
    reviewRounds: Object.values(state.reviewRounds ?? {}).reduce((sum, value) => sum + value, 0),
    lastVerdict: lastVerdict(state),
    updatedAt: lastVerdict(state)?.at ?? null,
    startedAt: state.startedAt ?? verdicts[0]?.at ?? null,
    finishedAt: done ? verdicts.at(-1)?.at ?? null : null,
    reworks: verdicts.filter((verdict) => verdict.value === 'NEEDS_FIX' || verdict.value === 'HANDOFF').length,
    humans: verdicts.filter((verdict) => verdict.value === 'HUMAN').length,
  }
}

const git = (root, args) => {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

export const commitsOf = (root, count = 8) =>
  git(root, ['log', `-${count}`, '--format=%h%x09%cI%x09%s'])
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, at, subject] = line.split('\t')
      return { hash, at, subject }
    })

export const PHASES = ['interview', 'study', 'setup', 'build', 'review', 'merged']

const exists = (root, ...parts) => existsSync(join(root, ...parts))

const interviewDone = (root) => {
  const path = join(root, '.scratch', 'interview.md')
  return existsSync(path) && /^Consent:\s*\S/m.test(readFileSync(path, 'utf8'))
}

const STARTER_FILES = new Set(['.git', '.gitignore', '.gitattributes', 'README.md', 'LICENSE', '.github', '.devcontainer', '.scratch', '.harness', '.DS_Store'])

const CONFIG = '.harness/config.yml'

const configCommitted = (root) => git(root, ['ls-files', '--', CONFIG]) !== ''

export const adoptedIntoExistingCode = (root) => {
  const additions = git(root, ['log', '--diff-filter=A', '--format=%H', '--', CONFIG]).split('\n').filter(Boolean)
  const before = additions.length ? `${additions.at(-1)}^` : 'HEAD'
  const names = git(root, ['ls-tree', '--name-only', before]).split('\n').filter(Boolean)
  return names.some((name) => !STARTER_FILES.has(name))
}

export const phaseOf = (root, slices, prs, adopted = false) => {
  if (slices.length > 0) {
    const open = slices.some((slice) => !slice.done)
    if (open) return 'build'
    if (prs.some((pr) => pr.state === 'OPEN')) return 'review'
    return prs.some((pr) => pr.state === 'MERGED') ? 'merged' : 'review'
  }
  if (exists(root, '.harness', 'config.yml')) return configCommitted(root) ? 'build' : 'setup'
  if (interviewDone(root)) return exists(root, '.harness', 'reference') ? 'study' : 'setup'
  return adopted ? 'study' : 'interview'
}

export const readPipeline = (root, { engine: given, commits = commitsOf, prs = () => [] } = {}) => {
  const engine = given ?? NO_ENGINE
  const specs = join(root, 'specs')
  const slices = existsSync(specs)
    ? readdirSync(specs, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => sliceOf(join(specs, entry.name), entry.name, engine))
        .filter(Boolean)
        .sort((a, b) => a.id.localeCompare(b.id))
    : []
  const active = slices.find((slice) => !slice.done && (slice.stage !== 1 || slice.lastVerdict)) ?? slices.find((slice) => !slice.done) ?? null
  const pullRequests = prs(root)
  const adopted = adoptedIntoExistingCode(root)
  return {
    root,
    product: configValue(root, 'product.id'),
    plugin: configValue(root, 'plugin'),
    language: configValue(root, 'language.user') ?? configValue(root, 'language.docs'),
    plain: configValue(root, 'language.plain') === 'true',
    installed: existsSync(join(root, '.harness', 'config.yml')),
    referenceFetched: existsSync(join(root, '.harness', 'reference')),
    branch: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || null,
    lanes: lanesOf(engine),
    layers: layersOf(engine),
    slices,
    active: active?.id ?? null,
    totals: { slices: slices.length, done: slices.filter((slice) => slice.done).length },
    commits: commits(root),
    prs: pullRequests,
    phase: phaseOf(root, slices, pullRequests, adopted),
    phases: PHASES,
    adopted,
    skipped: adopted ? ['interview'] : [],
    readAt: new Date().toISOString(),
  }
}

export const repositoryRoot = (start) => {
  let dir = resolve(start)
  while (true) {
    if (existsSync(join(dir, '.harness', 'config.yml')) || existsSync(join(dir, 'specs'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}


export const autoOpenRoot = (cwd) => {
  const root = repositoryRoot(cwd)
  if (root) return root
  try {
    if (!existsSync(join(cwd, '.git'))) return null
    if (existsSync(join(cwd, '.scratch', 'interview.md'))) return resolve(cwd)
    return readdirSync(cwd).every((name) => STARTER_FILES.has(name)) ? resolve(cwd) : null
  } catch {
    return null
  }
}

const runOf = (root) => {
  const pidFile = join(root, '.scratch', 'agent.pid')
  if (!existsSync(pidFile)) return { state: 'none', lines: [] }
  let going = false
  try {
    process.kill(Number(readFileSync(pidFile, 'utf8')), 0)
    going = true
  } catch {}
  const log = join(root, '.scratch', 'agent.log')
  const exit = join(root, '.scratch', 'agent.exit')
  const ended = existsSync(exit) ? `finished, exit ${readFileSync(exit, 'utf8').trim()}` : 'ended without an exit code'
  return { state: going ? 'going' : ended, lines: existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n').slice(-15) : [] }
}

const further = (a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || (a.queued ? 0 : 1) - (b.queued ? 0 : 1) || a.position - b.position

export const mergeSlices = (here, inWorktrees) => {
  const byId = new Map(here.map((slice) => [slice.id, slice]))
  for (const slice of inWorktrees) {
    const seen = byId.get(slice.id)
    if (!seen || further(slice, seen) > 0) byId.set(slice.id, slice)
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

if (runsAsCli(import.meta.url)) {
  const root = resolve(process.argv[2] ?? '.')
  const engine = await engineOf(root)
  const state = readPipeline(root, { engine })
  const worktrees = git(root, ['worktree', 'list', '--porcelain']).split('\n').filter((line) => line.startsWith('worktree ')).map((line) => line.slice(9)).filter((path) => resolve(path) !== root)
  const inWorktrees = worktrees.flatMap((path) => readPipeline(path, { engine, commits: () => [] }).slices)
  const slices = mergeSlices(state.slices, inWorktrees)
  const active = slices.find((slice) => !slice.done && slice.lastVerdict) ?? slices.find((slice) => !slice.done)
  const totals = { slices: slices.length, done: slices.filter((slice) => slice.done).length }
  console.log(JSON.stringify({ ...state, slices, active: active?.id ?? null, totals, run: runOf(root) }))
}
