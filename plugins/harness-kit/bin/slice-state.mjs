import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FAILING_TEST_STAGES, SliceError } from './slice-stages.mjs'
import { repositoryOf } from './slice-repo.mjs'

const digestOf = (state) => {
  const { digest: _ignored, ...content } = state
  return createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16)
}

export const statePath = (dir) => join(dir, '.slice-state.json')

export const load = (dir) => {
  if (!existsSync(statePath(dir))) throw new SliceError(`No slice state in ${dir}. Run: slice init ${dir}`)
  const state = JSON.parse(readFileSync(statePath(dir), 'utf8'))
  if (state.digest !== digestOf(state)) {
    throw new SliceError(`${statePath(dir)} was edited by hand. Change slice state only through the slice CLI.`, 4)
  }
  return state
}

export const headCommit = (cwd) => {
  const head = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd, encoding: 'utf8' })
  return head.status === 0 ? head.stdout.trim() : null
}

export const save = (dir, state) => {
  const cycle = currentCycle(state)
  if (state.stage === 2 && cycle && cycle.startedAt === undefined) cycle.startedAt = headCommit(repositoryOf(dir))
  for (const item of state.verdicts ?? []) if (item.note) item.note = redact(item.note)
  state.digest = digestOf(state)
  writeFileSync(statePath(dir), `${JSON.stringify(state, null, 2)}\n`)
  return state
}

export const currentCycle = (state) => state.cycles[state.cycle] ?? null

export const testsOf = (cycle) => cycle?.tests ?? (cycle?.test ? [{ test: cycle.test, file: cycle.file ?? null }] : [])
export const testLabel = ({ test, file }) => `\`${test}\`${file ? ` in \`${file}\`` : ''}`

const GUARD_KINDS = ['guard', 'e2e']
export const isGuard = (cycle) => GUARD_KINDS.includes(cycle?.kind)

const SECRET_NAME = '(?:[\\w.-]*[_.-]|[a-z0-9]+)?(?:cookie|authorization|auth|token|secret|passw(?:or)?d|api[_-]?key|session|credentials?|private[_-]?key)(?:[_.-]?(?:id|key|value|token|secret))?'

const SECRETS = [
  [new RegExp(`\\b(${SECRET_NAME})(\\s*:\\s*)[^\\n]*`, 'gi'), '$1$2[redacted]'],
  [new RegExp(`\\b(${SECRET_NAME})(\\s*=\\s*)[^;&,\\s]+`, 'gi'), '$1$2[redacted]'],
  [/\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted]'],
]

export const redact = (text) => SECRETS.reduce((clean, [pattern, replacement]) => clean.replace(pattern, replacement), text)

export const finishedAcs = (state) =>
  state.acs.filter((ac) => {
    const own = state.cycles.flatMap((cycle, index) => (cycle.ac === ac ? [index] : []))
    return own.length > 0 && own.every((index) => index < state.cycle)
  })

export const stageOf = (dir) => (existsSync(statePath(dir)) ? load(dir).stage : undefined)
export const writesCode = (stage) => typeof stage === 'number' && stage >= 2 && stage <= 9

export const slicesUnder = (root) => {
  const specs = join(root, 'specs')
  if (!existsSync(specs)) return []
  return readdirSync(specs)
    .map((name) => join(specs, name))
    .filter((dir) => existsSync(statePath(dir)))
}

export const waitingForHuman = (root = '.') =>
  slicesUnder(root).some((dir) => {
    try {
      return Boolean(JSON.parse(readFileSync(statePath(dir), 'utf8')).blocked)
    } catch {
      return false
    }
  })

export const failingTestExpected = (root = '.') =>
  slicesUnder(root).some((dir) => {
    try {
      const state = JSON.parse(readFileSync(statePath(dir), 'utf8'))
      return FAILING_TEST_STAGES.includes(state.stage) && state.cycle < (state.cycles?.length ?? 0)
    } catch {
      return false
    }
  })
