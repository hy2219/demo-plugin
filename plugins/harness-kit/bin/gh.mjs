import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

export const DISPLAY_NAME = 'harness'
export const NO_AGENT = ['-o', 'IdentityAgent=none']
export const LAUNCHER = 'harness-kit/bin/in-codespace.sh'

export const pathOfLoginShell = (spawn = spawnSync, shell = process.env.SHELL) => {
  if (!shell || process.platform === 'win32') return ''
  const result = spawn(shell, ['-lc', 'printf %s "$PATH"'], { encoding: 'utf8', timeout: 5000 })
  return result.status === 0 ? String(result.stdout ?? '').trim() : ''
}

export const loginEnvironment = (env = process.env, shellPath = pathOfLoginShell()) => {
  const { GH_TOKEN, GITHUB_TOKEN, ...rest } = env
  return shellPath ? { ...rest, PATH: [rest.PATH, shellPath].filter(Boolean).join(delimiter) } : rest
}

const executable = (path) => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const onPath = (path, name) => (path ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, name)).find(executable) ?? null

const versionOf = (dir) => (dir.match(/(\d+(?:\.\d+)*)$/)?.[1] ?? '0').split('.').map(Number)

const newer = (a, b) => {
  const [x, y] = [versionOf(a), versionOf(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0)
  return 0
}

export const bundledGh = ({ platform = process.platform, home = homedir(), env = process.env } = {}) => {
  const windows = platform === 'win32'
  const caches = windows ? env.LOCALAPPDATA ?? join(home, 'AppData', 'Local') : platform === 'darwin' ? join(home, 'Library', 'Caches') : env.XDG_CACHE_HOME ?? join(home, '.cache')
  let dirs = []
  try {
    dirs = readdirSync(caches).filter((name) => name.startsWith('copilot-desktop-gh-')).sort(newer)
  } catch {
    return null
  }
  return dirs.map((dir) => join(caches, dir, windows ? 'gh.exe' : 'gh')).find(executable) ?? null
}

export const ghCommand = ({ platform = process.platform, env = process.env, home = homedir(), shellPath = () => pathOfLoginShell() } = {}) => {
  const name = platform === 'win32' ? 'gh.exe' : 'gh'
  return onPath(env.PATH ?? env.Path, name) ?? onPath(shellPath(), name) ?? bundledGh({ platform, home, env })
}

const gitDirOf = (root) => {
  const dot = join(root, '.git')
  if (!existsSync(dot)) return null
  if (statSync(dot).isDirectory()) return dot
  const pointer = readFileSync(dot, 'utf8').match(/^gitdir:\s*(.+)$/m)?.[1]?.trim()
  if (!pointer) return null
  const worktree = resolve(root, pointer)
  const common = join(worktree, 'commondir')
  return existsSync(common) ? resolve(worktree, readFileSync(common, 'utf8').trim()) : worktree
}

export const repoOf = (root) => {
  const dir = gitDirOf(root)
  if (!dir || !existsSync(join(dir, 'config'))) return null
  let origin = false
  for (const line of readFileSync(join(dir, 'config'), 'utf8').split('\n')) {
    const section = line.match(/^\s*\[(.+)\]\s*$/)
    if (section) {
      origin = /^remote\s+"origin"$/.test(section[1].trim())
      continue
    }
    const url = origin && line.match(/^\s*url\s*=\s*(.+?)\s*$/)?.[1]
    if (url) return url.match(/github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/)?.[1] ?? null
  }
  return null
}

export const listArgs = (repo) => ['codespace', 'list', '-R', repo, '--json', 'name,displayName,state']

export const codespaceIn = (listed) => {
  const all = Array.isArray(listed) ? listed : []
  return all.find((codespace) => codespace.displayName === DISPLAY_NAME) ?? null
}

export const sshArgs = (name, words) => ['codespace', 'ssh', '-c', name, '--', ...NO_AGENT, 'bash', LAUNCHER, ...words]
