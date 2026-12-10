import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SliceError } from './slice-stages.mjs'
import { headerList, isGlob, listedIn, repositoryOf, sliceName, languageOf, notProduction, productionIn, globPattern, git, repositoryFiles } from './slice-repo.mjs'
import { statePath, load, writesCode, testsOf, slicesUnder } from './slice-state.mjs'
import { plannedCompanions, temporaryLeftFor, touchesOf } from './slice-spec.mjs'

const DOC = /^docs\/|\.md$/

const changedSince = (root, base) => {
  const tracked = git(root, ['diff', '--name-only', '--no-renames', base]).stdout ?? ''
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard']).stdout ?? ''
  return new Set(`${tracked}\n${untracked}`.split('\n').filter(Boolean))
}

export const unchangedCompanions = (dir, state) => {
  if (!state.base) return []
  const root = repositoryOf(dir)
  const { touches, checked, rules, journeys, featureMap } = plannedCompanions(dir)
  const docs = touches.filter((path) => DOC.test(path))
  const temporary = temporaryLeftFor(dir).map(({ path }) => path)
  const required = [...new Set([...rules.flatMap((rule) => rule.also), ...(journeys.length ? [featureMap] : []), ...docs])].filter((path) => !isGlob(path) && !listedIn(checked, path))
  required.push(...temporary.filter((path) => !isGlob(path) && !required.includes(path)))
  const changed = [...changedSince(root, state.base)]
  return required.filter((path) => !changed.some((file) => file === path || file.startsWith(`${path.replace(/\/$/, '')}/`)))
}

export const uncommittedProduction = (dir) => {
  const cwd = repositoryOf(dir)
  const status = git(cwd, ['status', '--porcelain', '--untracked-files=all'])
  if (status.status !== 0) return []
  const production = productionIn(cwd)
  const inSlice = notOwnedByOtherSlices(dir)
  return status.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3).split(' -> ').at(-1))
    .filter((path) => !path.startsWith('.scratch/') && production(path) && inSlice(path))
}

const locate = (dir, file) => {
  const root = repositoryOf(dir)
  if (existsSync(join(root, file))) return { path: join(root, file) }
  const matches = repositoryFiles(root).filter((path) => path === file || path.endsWith(`/${file}`))
  if (matches.length === 1) return { path: join(root, matches[0]) }
  return { path: null, problem: matches.length ? `${file} matches ${matches.length} files: name its path in tasks.md` : `${file} does not exist` }
}

const fileDigest = (dir, file) => {
  const { path } = locate(dir, file)
  return path ? createHash('sha256').update(readFileSync(path)).digest('hex') : null
}

const missingTestProblem = (dir, id, { test, file }) => {
  const { path, problem } = locate(dir, file)
  if (!path) return `${id}: ${problem}, so its finished cycle has no test`
  if (!readFileSync(path, 'utf8').includes(test)) return `${id}: ${file} has no test named "${test}", so its finished cycle has no test`
  return null
}

export const missingFinishedTests = (dir, state) =>
  state.cycles
    .slice(0, Math.max(state.cycle, 0))
    .filter((cycle) => !cycle.retired)
    .flatMap((cycle) => testsOf(cycle).filter(({ file }) => file).map((test) => missingTestProblem(dir, cycle.id, test)))
    .filter(Boolean)

const retiredBy = (dir) => (existsSync(join(dir, 'spec.md')) ? headerList(readFileSync(join(dir, 'spec.md'), 'utf8'), 'Retires') : [])

export const missingTestsOfDoneSlices = (dir) => {
  const retired = retiredBy(dir)
  return slicesUnder(repositoryOf(dir))
    .filter((other) => resolve(other) !== resolve(dir))
    .flatMap((other) => {
      const state = load(other)
      if (state.stage !== 'done') return []
      return missingFinishedTests(other, state)
        .filter((problem) => !retired.includes(`${sliceName(other)} ${problem.split(':')[0]}`))
        .map((problem) => `${sliceName(other)} ${problem}`)
    })
}

export const DONE_TEST_GONE =
  'A finished slice keeps its tests: restore each one. When this slice changes that behaviour on purpose, name it on "Retires:" in spec.md (<slice> <task>, comma-separated) with the reason in plan.md.'

export const testFilesOf = (cycle) => [...new Set(testsOf(cycle).map(({ file }) => file).filter(Boolean))]

export const lockReviewedTest = (dir, cycle) => {
  const files = testFilesOf(cycle)
  if (files.length === 1) cycle.reviewedTest = fileDigest(dir, files[0])
  else if (files.length > 1) cycle.reviewedTest = Object.fromEntries(files.map((file) => [file, fileDigest(dir, file)]))
}

export const requireUnchangedTest = (dir, cycle) => {
  const files = testFilesOf(cycle)
  if (!files.length || !cycle.reviewedTest) return
  const locked = typeof cycle.reviewedTest === 'string' ? { [files[0]]: cycle.reviewedTest } : cycle.reviewedTest
  const changed = Object.entries(locked).filter(([file, digest]) => fileDigest(dir, file) !== digest).map(([file]) => file)
  if (changed.length) {
    throw new SliceError(
      `${changed.join(', ')} changed after its Red run. Implementation never edits the cycle's test: restore it. A test finding goes through the stage-5 review (NEEDS_FIX), which reopens the test for the fix round.`,
    )
  }
}

const touchedPaths = (dir) => (existsSync(join(dir, 'spec.md')) ? touchesOf(dir).map((touch) => touch.replace(/\/$/, '')) : [])

const matchesTouch = (touch, path) => path === touch || path.startsWith(`${touch}/`) || globPattern(touch).test(path)

export const notOwnedByOtherSlices = (dir) => {
  const own = touchedPaths(dir)
  const specs = join(repositoryOf(dir), 'specs')
  const others = existsSync(specs)
    ? readdirSync(specs)
        .map((name) => join(specs, name))
        .filter((other) => other !== dir && resolve(other) !== resolve(dir) && existsSync(statePath(other)) && writesCode(load(other).stage))
        .flatMap(touchedPaths)
    : []
  return (path) => own.some((touch) => matchesTouch(touch, path)) || !others.some((touch) => matchesTouch(touch, path))
}

export const taskCountAdvice = (cycles, limits) => {
  const tested = cycles.filter((cycle) => cycle.test)
  const perAc = Object.entries(Object.groupBy(tested, (cycle) => cycle.ac)).filter(([, own]) => own.length > limits.tasks_per_ac)
  const problems = perAc.map(([ac, own]) => `${ac} has ${own.length} test tasks (limit ${limits.tasks_per_ac})`)
  if (tested.length > limits.tasks_per_slice) problems.push(`the slice has ${tested.length} test tasks (limit ${limits.tasks_per_slice})`)
  if (problems.length === 0) return null
  return `${problems.join('; ')}. Write variations of one rule on one layer as one table test, or give the reason in plan.md (advice only).`
}

export const cycleSizeAdvice = (changes, budget, language = {}) => {
  const excluded = notProduction(language)
  const production = changes.filter((change) => !excluded.some((pattern) => pattern.test(change.path)))
  const lines = production.reduce((sum, change) => sum + change.lines, 0)
  if (production.length <= budget.cycle_files && lines <= budget.cycle_lines) return null
  return `This cycle changed ${production.length} production files, ${lines} lines (budget ${budget.cycle_files} files, ${budget.cycle_lines} lines). Consider splitting the task in tasks.md (advice only).`
}

export const changesInTree = (dir, base = 'HEAD') => {
  const cwd = repositoryOf(dir)
  const tracked = spawnSync('git', ['diff', '--no-renames', '--numstat', base], { cwd, encoding: 'utf8' })
  const untracked = spawnSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd, encoding: 'utf8' })
  if (tracked.status !== 0 || untracked.status !== 0) return []
  return [
    ...tracked.stdout.split('\n').filter(Boolean).map((line) => {
      const [added, removed, path] = line.split('\t')
      return { path, lines: (Number(added) || 0) + (Number(removed) || 0) }
    }),
    ...untracked.stdout.split('\n').filter(Boolean).map((path) => ({ path, lines: readFileSync(join(cwd, path), 'utf8').split('\n').length })),
  ]
}

const BEHAVIOUR = /\b(return|if|else|when|for|while|do|try|catch|switch|case)\b|&&|\|\|/
const branchOperatorsOf = (language) => {
  const byFiles = Object.entries(language.branch_operators ?? {}).map(([glob, operators]) => [globPattern(glob), operators.map((operator) => new RegExp(operator))])
  return (path) => byFiles.filter(([files]) => files.test(path)).flatMap(([, operators]) => operators)
}
const NOT_IMPLEMENTED = /not implemented/i
const behaviourOf = (language) => {
  const branchOperators = branchOperatorsOf(language)
  const placeholders = [NOT_IMPLEMENTED, ...(language.placeholders ?? []).map((pattern) => new RegExp(pattern))]
  const behaviourByFiles = Object.entries(language.behaviour ?? {}).map(([glob, patterns]) => [globPattern(glob), patterns.map((pattern) => new RegExp(pattern))])
  const behaviourOfPath = (path) => behaviourByFiles.filter(([files]) => files.test(path)).flatMap(([, patterns]) => patterns)
  return (path, line) => {
    const text = line.replace(/\/\*.*?\*\//g, '').replace(/(^|\s)(\/\/|#).*$/, '')
    const acts = BEHAVIOUR.test(text) || behaviourOfPath(path).some((pattern) => pattern.test(text)) || branchOperators(path).some((operator) => operator.test(text))
    return acts && !placeholders.some((placeholder) => placeholder.test(text))
  }
}
const COMMENT = /^\s*(\/\/|\/?\*)/

const addedLines = (cwd, path, base = 'HEAD') => {
  const diff = spawnSync('git', ['diff', '--no-renames', '--unified=0', base, '--', path], { cwd, encoding: 'utf8' })
  if (diff.status === 0 && diff.stdout) {
    let line = 0
    return diff.stdout.split('\n').flatMap((text) => {
      const hunk = text.match(/^@@ -\S+ \+(\d+)/)
      if (hunk) line = Number(hunk[1])
      if (hunk || !text.startsWith('+') || text.startsWith('+++')) return []
      return [{ line: line++, text: text.slice(1) }]
    })
  }
  return readFileSync(join(cwd, path), 'utf8').split('\n').map((text, index) => ({ line: index + 1, text }))
}

const behaviourLinesSince = (cwd, base) => {
  const hasBehaviour = behaviourOf(languageOf(cwd))
  return (path) =>
    addedLines(cwd, path, base)
      .filter(({ text }) => hasBehaviour(path, text) && !COMMENT.test(text))
      .map(({ line }) => `${path}:${line}`)
}

const behaviourIn = (cwd, paths, cycle, base, inSlice = () => true) => {
  const production = productionIn(cwd)
  return paths
    .filter((path) => !testFilesOf(cycle).includes(path) && production(path) && inSlice(path) && existsSync(join(cwd, path)))
    .flatMap(behaviourLinesSince(cwd, base))
}

export const requirePlaceholdersOnly = (dir, cycle) => {
  const base = cycle?.startedAt ?? 'HEAD'
  const behaviour = behaviourIn(repositoryOf(dir), changesInTree(dir, base).map(({ path }) => path), cycle, base, notOwnedByOtherSlices(dir))
  if (behaviour.length) {
    throw new SliceError(
      `Stage 2 adds product code only as signatures with a placeholder body (one that only raises a not-implemented error, or a placeholder that \`language.placeholders\` in .harness/code-rules.json names). Behaviour belongs to stage 4: ${behaviour.join(', ')}. Lines from an earlier cycle belong in a commit made before this cycle started.`,
    )
  }
}

export const requireNoNewFiles = (dir, cycle) => {
  const cwd = repositoryOf(dir)
  const added = git(cwd, ['diff', '--name-only', '--no-renames', '--diff-filter=A', cycle?.startedAt ?? 'HEAD']).stdout ?? ''
  const untracked = git(cwd, ['ls-files', '--others', '--exclude-standard']).stdout ?? ''
  const production = productionIn(cwd)
  const inSlice = notOwnedByOtherSlices(dir)
  const made = `${added}\n${untracked}`.split('\n').filter((path) => path && production(path) && inSlice(path))
  if (made.length) {
    throw new SliceError(
      `A Guard checks behaviour that exists, and this cycle made ${made.join(', ')}. What a task makes starts from a failing test: write the task as Red in tasks.md, then slice handoff <dir> 1 "problem: … ask: … done when: …" and slice sync-tasks <dir>.`,
    )
  }
}

export const ownChangesLeft = (dir, cycle) => {
  const cwd = repositoryOf(dir)
  const status = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd, encoding: 'utf8' })
  if (status.status !== 0) return []
  const production = productionIn(cwd)
  const behaviourLines = behaviourLinesSince(cwd, cycle?.startedAt ?? 'HEAD')
  const placeholderOnly = (path) =>
    production(path) && existsSync(join(cwd, path)) && addedLines(cwd, path, cycle?.startedAt ?? 'HEAD').length > 0 && behaviourLines(path).length === 0
  const uncommitted = status.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3).split(' -> ').at(-1))
    .filter((path) => production(path) && !testFilesOf(cycle).includes(path) && !placeholderOnly(path))
  const committed = cycle?.startedAt
    ? behaviourIn(cwd, changesInTree(dir, cycle.startedAt).map(({ path }) => path), cycle, cycle.startedAt, notOwnedByOtherSlices(dir)).map((line) => line.replace(/:\d+$/, ''))
    : []
  return [...new Set([...uncommitted, ...committed])]
}

export const featureBranchOf = (dir) => {
  const root = repositoryOf(dir)
  const branch = git(root, ['branch', '--show-current']).stdout?.trim() ?? ''
  const ending = `--${sliceName(dir)}`
  if (!branch.endsWith(ending)) return null
  const name = branch.slice(0, -ending.length)
  const tip = git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])
  if (tip.status !== 0) return null
  const holds = (commit) => Boolean(commit) && git(root, ['merge-base', '--is-ancestor', tip.stdout.trim(), commit]).status === 0
  return { name, holds }
}
