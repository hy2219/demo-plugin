import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { harnessSourceIn, humanGateGlobs, readHumanGateGlobs, globPattern, git, listedIn, languageOf, productionIn } from './slice-repo.mjs'
import { statePath, stageOf, writesCode } from './slice-state.mjs'
import { briefText, consentGiven, operatorChecked, touchesOf } from './slice-spec.mjs'
import { SliceError } from './slice-stages.mjs'
import { writtenByInstall } from './install.mjs'
import { parseYaml, valueAt } from './config.mjs'


const NOT_PRODUCT_CODE = /^(specs|docs|\.harness|\.github|\.devcontainer|\.specify|\.githooks|scripts\/agent-hooks|\.scratch\/domain)\/|(^|\/)[^/]+\.md$|^\.(gitignore|gitattributes|dockerignore|editorconfig|gitleaks\.toml|env\.template)$/
const OPEN_TASK = /^- \[ \]/m

const specsUnder = (root) => {
  const specs = join(root, 'specs')
  if (!existsSync(specs)) return []
  return readdirSync(specs)
    .map((name) => ({ name, dir: join(specs, name) }))
    .filter(({ dir }) => existsSync(join(dir, 'spec.md')))
}

const hasOpenTasks = (dir) => existsSync(join(dir, 'tasks.md')) && OPEN_TASK.test(readFileSync(join(dir, 'tasks.md'), 'utf8'))

const harnessRelease = (root, staged, before, diff) =>
  staged.includes('.harness/config.yml') &&
  (git(root, ['cat-file', '-e', `${before}:.harness/config.yml`]).status !== 0 ||
    /^[-+]plugin:/m.test(git(root, ['diff', diff, '--', '.harness/config.yml']).stdout ?? ''))

const broughtByMerge = (root) => {
  if (git(root, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']).status !== 0) return new Set()
  return new Set((git(root, ['diff', '--name-only', 'HEAD...MERGE_HEAD']).stdout ?? '').split('\n').filter(Boolean))
}

export const guard = (root = '.', { staged = [], onBase = () => false, before = 'HEAD', diff = '--cached', ranged = false, onDefault = null } = {}) => {
  const specs = specsUnder(root).filter(({ name }) => !onBase(name)).map((spec) => ({ ...spec, stage: stageOf(spec.dir) }))
  const started = (stage) => typeof stage === 'number' || (ranged && stage === 'done')
  const writing = ranged ? (stage) => started(stage) && stage !== 1 : writesCode
  const releasing = harnessRelease(root, staged, before, diff)
  const installs = !specs.some(({ stage }) => typeof stage === 'number') || releasing ? writtenByInstall(root) : () => false
  const unstarted = specs.filter(({ dir }) => consentGiven(dir) && !existsSync(statePath(dir)))
  const problems = unstarted
    .filter(({ dir }) => hasOpenTasks(dir))
    .map(({ name }) => `specs/${name}: consented with open tasks but has no slice state. Run: slice init specs/${name}, then follow slice-pipeline stage by stage.`)
  const isHarnessSource = harnessSourceIn(root)
  const productSource = languageOf(root).product_source?.length ? productionIn(root) : () => true
  const inSlice = specs.some(({ stage }) => started(stage))
  const merged = ranged ? new Set() : broughtByMerge(root)
  const code = specs.some(({ stage }) => writing(stage))
    ? []
    : staged.filter((path) => !merged.has(path) && !isHarnessSource(path) && !NOT_PRODUCT_CODE.test(path) && !installs(path) && (!inSlice || productSource(path)))
  if (code.length > 0) {
    const aligning = specs.find(({ stage }) => stage === 1)
    const fresh = specs.find(({ dir, stage }) => stage === undefined && !consentGiven(dir))
    const late = specs.find(({ stage }) => typeof stage === 'number' && stage > 9) ?? (unstarted.length || fresh ? undefined : specs.find(({ stage }) => stage === 'done'))
    const next = aligning
      ? `specs/${aligning.name} is at stage 1 (align). Record its verdict and advance (slice verdict, slice advance)`
      : late
        ? `specs/${late.name} is at stage ${late.stage}, past the stages that write code. Set the change aside (git stash), then either add a test task to its tasks.md and run slice handoff specs/${late.name} 1 "problem: … ask: … done when: …" and slice sync-tasks specs/${late.name}, or run slice handoff specs/${late.name} 2 naming the finished cycle (T…) whose code is wrong; bring the change back in that cycle`
      : unstarted[0]
        ? `Run: slice init specs/${unstarted[0].name}`
        : fresh
          ? `specs/${fresh.name} has no slice state and no consent yet: finish its plan, ask for consent (harness-loop §2), then run: slice init specs/${fresh.name}`
          : 'Write the spec and brief (harness-loop), get consent, then run: slice init specs/<NNN-name>'
    problems.push(`${code.join(', ')}: product code is committed only at a slice stage that writes code (2 to 9). ${next}, and commit at the stage that changes it.`)
  }
  if (onDefault) {
    const own = staged.filter((path) => !merged.has(path) && !isHarnessSource(path) && !installs(path) && (/^specs\//.test(path) || (!NOT_PRODUCT_CODE.test(path) && productSource(path))))
    if (own.length > 0) problems.push(`${own.join(', ')}: ${onDefault.problem}`)
  }
  const fetched = staged.filter((path) => path.startsWith('.harness/reference/'))
  if (fetched.length > 0) {
    problems.push(`.harness/reference/ (${fetched.length} files): the fetched reference is read at install and update only and never committed. Unstage it (git rm -r -q --cached .harness/reference) and keep the .gitignore line install writes.`)
  }
  const atBase = ranged ? git(root, ['show', `${before}:.harness/config.yml`]) : { status: 1 }
  const baseGates = atBase.status === 0 ? humanGateGlobs(valueAt(parseYaml(atBase.stdout), 'human_gates')) : []
  const gates = [...new Set([...baseGates, ...readHumanGateGlobs(root)])].map(globPattern)
  const installedGate = ranged && !releasing ? () => false : installs
  const approved = (path) => specs.some(({ dir }) => listedIn(touchesOf(dir), path) && operatorChecked(dir))
  const unapproved = staged.filter((path) => !path.startsWith('.harness/reference/') && gates.some((gate) => gate.test(path)) && !installedGate(path) && !approved(path))
  if (unapproved.length > 0) {
    problems.push(
      `${unapproved.join(', ')}: a human gate (human_gates in .harness/config.yml). Name it on "Touches:" of the slice that changes it, ask the requester (harness-loop §5) and write their answer on "Operator check:" in that feature's brief, then commit.`,
    )
  }
  return problems
}

const defaultBranch = (root) =>
  ['origin/HEAD', 'origin/main', 'main'].find((ref) => git(root, ['rev-parse', '--verify', '--quiet', ref]).status === 0)

const finishedOn = (root, base, name) => {
  const state = git(root, ['show', `${base}:specs/${name}/.slice-state.json`])
  if (state.status !== 0) return true
  try {
    return JSON.parse(state.stdout).stage === 'done'
  } catch {
    return true
  }
}

const mergedInto = (root, base) =>
  base ? (name) => git(root, ['cat-file', '-e', `${base}:specs/${name}/spec.md`]).status === 0 && finishedOn(root, base, name) : () => false

const defaultBranchName = (root, base) =>
  base === 'origin/HEAD' ? (git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).stdout ?? '').trim().replace(/^origin\//, '') : base?.replace(/^origin\//, '')

const onDefaultBranch = (root, base) => {
  const name = base && defaultBranchName(root, base)
  const head = git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  return name && head.status === 0 && head.stdout.trim() === name
    ? { problem: `this is the default branch ${name}. A request is planned and built on its own branch: git switch -c feat/<feature>, push it and open its draft PR (harness-loop §0), then go on there.` }
    : null
}

export const featureBranchProblem = (root, dir) => {
  const base = defaultBranch(root)
  const onDefault = onDefaultBranch(root, base)
  return onDefault && !mergedInto(root, base)(basename(dir)) ? `${dir}: ${onDefault.problem}` : null
}

export const branchState = (root) => {
  if (git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).status !== 0) return { onBase: () => false }
  const base = defaultBranch(root)
  return { onBase: mergedInto(root, base), onDefault: onDefaultBranch(root, base) }
}

export const rangeState = (root, range = '') => {
  const [from, to, ...more] = range.split('..')
  const mergeBase = from && to && !more.length && ![from, to].some((ref) => ref.startsWith('-')) ? git(root, ['merge-base', from, to]) : { status: 1 }
  if (mergeBase.status !== 0) throw new SliceError(`usage: slice guard --range <base>..<head>, two commits this clone has (fetch the base first); got "${range}"`)
  const before = mergeBase.stdout.trim()
  const diff = `${before}..${to}`
  return { staged: git(root, ['diff', '--name-only', diff]).stdout.split('\n').filter(Boolean), onBase: mergedInto(root, from), before, diff, ranged: true }
}

export const stagedFiles = (root) =>
  (spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: root, encoding: 'utf8' }).stdout ?? '').split('\n').filter(Boolean)
